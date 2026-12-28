<script setup lang="ts">
import { computed, onUnmounted, reactive, ref, watch } from 'vue'
import { Utensils, Plus, RefreshCw } from '@lucide/vue'
import type { Viewer } from '../../../shared/access.ts'
import {
  detectConflicts,
  dineNames,
  dietNames,
  periodNames,
  statusNames,
  payMethodNames,
  txnTypeNames,
  type CanteenData,
  type CanteenOrder,
  type CanteenResident,
  type CanteenStatus,
  type CanteenTransaction,
  type DineType,
  type DietRequirement,
  type MealPeriod,
  type PayMethod,
} from '../../../shared/canteen.ts'
import { request, send } from '../../api.ts'

const props = defineProps<{ viewer: Viewer }>()
const staff = props.viewer.permissions.includes('canteen')

const data = ref<CanteenData>()
const error = ref('')
const notice = ref('')
const statsDate = ref('')
let requestId = 0

function dateOffset(days: number) {
  return new Date(Date.now() + 8 * 3600000 + days * 86400000).toISOString().slice(0, 10)
}
statsDate.value = dateOffset(0)
const dietOptions = Object.entries(dietNames) as [keyof typeof dietNames, string][]

async function refresh() {
  const current = ++requestId
  error.value = ''
  try {
    const query = staff && statsDate.value ? '?date=' + statsDate.value : ''
    const latest = await request<CanteenData>('canteen' + query)
    if (current === requestId) data.value = latest
  } catch (e) {
    if (current === requestId) error.value = e instanceof Error ? e.message : '加载失败'
  }
}
refresh()
const timer = setInterval(() => {
  if (!document.hidden) void refresh()
}, 30000)
onUnmounted(() => clearInterval(timer))

const yuan = (cents: number) => (cents / 100).toFixed(2)
// 数据库时间戳为 UTC（CURRENT_TIMESTAMP），展示时转到北京时间。
function fmtTime(value: string | null | undefined) {
  if (!value) return ''
  const iso = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}/.test(value)
    ? value.replace(' ', 'T') + 'Z'
    : value
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return value
  return new Date(d.getTime() + 8 * 3600000).toISOString().slice(0, 16).replace('T', ' ')
}
const orderRows = computed(() =>
  staff ? (data.value?.orders ?? []) : (data.value?.myOrders ?? []),
)
function payLabel(o: CanteenOrder) {
  const money = `¥${yuan(o.amountCents)}`
  if (o.payMethod === 'balance') {
    if (o.refunded) return `${money} 余额·已退款`
    return `${money} 余额·${o.paid ? '已付' : '待扣'}`
  }
  return `${money} 到店支付`
}

// ---------- 居民点餐 ----------
const form = reactive({
  dishId: 0,
  quantity: 1,
  mealDate: dateOffset(1),
  period: 'lunch' as MealPeriod,
  dineType: 'dine_in' as DineType,
  address: '',
  expectedTime: '',
  dietRequirement: 'regular' as DietRequirement,
  payMethod: 'offline' as PayMethod,
})
const acknowledged = ref(false)
const submitting = ref(false)
const selectedDish = computed(() => data.value?.dishes.find((d) => d.id === form.dishId))
watch(
  () => data.value?.dishes,
  (dishes) => {
    if (dishes?.length && !dishes.some((d) => d.id === form.dishId)) {
      form.dishId = dishes[0].id
      form.period = dishes[0].periods[0] ?? 'lunch'
    }
  },
)
watch(
  () => form.dishId,
  (id) => {
    const dish = data.value?.dishes.find((d) => d.id === id)
    acknowledged.value = false
    if (dish && !dish.periods.includes(form.period)) form.period = dish.periods[0] ?? 'lunch'
  },
)
const conflicts = computed(() =>
  selectedDish.value && data.value?.profile
    ? detectConflicts(selectedDish.value, data.value.profile)
    : [],
)
watch(conflicts, () => (acknowledged.value = false))

async function submitOrder() {
  if (!form.dishId) {
    error.value = '请选择套餐'
    return
  }
  if (conflicts.value.length && !acknowledged.value) return
  submitting.value = true
  error.value = ''
  try {
    const result = (await send('canteen/orders', {
      ...form,
      confirm: acknowledged.value,
    })) as { orderNo: string; pickupCode: string; amountCents: number; paid: boolean }
    notice.value = result.paid
      ? `下单成功并支付 ¥${yuan(result.amountCents)}：${result.orderNo}，取餐码 ${result.pickupCode}`
      : `下单成功：${result.orderNo}，取餐码 ${result.pickupCode}`
    acknowledged.value = false
    await refresh()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '下单失败'
  } finally {
    submitting.value = false
  }
}

async function cancelOrder(o: CanteenOrder) {
  if (!window.confirm(`确定取消订单 ${o.orderNo} 吗？`)) return
  try {
    const result = (await send(`canteen/orders/${o.id}/cancel`)) as {
      refundedAmountCents?: number
    }
    notice.value = result.refundedAmountCents
      ? `订单已取消，退款 ¥${yuan(result.refundedAmountCents)} 已退回食堂余额`
      : '订单已取消'
    await refresh()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '取消失败'
  }
}

// ---------- 居民钱包 ----------
const txnRows = computed<CanteenTransaction[]>(() => data.value?.transactions ?? [])
async function recharge() {
  const input = window.prompt('模拟充值：请输入金额（元），例如 50')
  if (input === null) return
  const amountYuan = Number(input)
  if (!Number.isFinite(amountYuan) || amountYuan <= 0) {
    error.value = '请输入大于 0 的充值金额'
    return
  }
  const amountCents = Math.round(amountYuan * 100)
  if (amountCents > 5_000_000) {
    error.value = '单笔充值不能超过 50000 元'
    return
  }
  try {
    await send('canteen/wallet/recharge', { amountCents })
    notice.value = `充值成功 ¥${yuan(amountCents)}`
    await refresh()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '充值失败'
  }
}

// ---------- 评价 ----------
const reviewTarget = ref<CanteenOrder | null>(null)
const reviewScore = ref(5)
const reviewText = ref('')
function openReview(o: CanteenOrder) {
  reviewTarget.value = o
  reviewScore.value = 5
  reviewText.value = ''
}
async function submitReview() {
  if (!reviewTarget.value) return
  try {
    await send(`canteen/orders/${reviewTarget.value.id}/review`, {
      score: reviewScore.value,
      review: reviewText.value,
    })
    reviewTarget.value = null
    notice.value = '评价已提交，感谢反馈'
    await refresh()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '评价失败'
  }
}

// ---------- 履约进度时间线 ----------
const timelineTarget = ref<CanteenOrder | null>(null)
function openTimeline(o: CanteenOrder) {
  timelineTarget.value = o
}
interface TimelineStep {
  label: string
  time: string
  done: boolean
}
const timelineSteps = computed<TimelineStep[]>(() => {
  const o = timelineTarget.value
  if (!o) return []
  const inStatus = (...list: CanteenStatus[]) => list.includes(o.status) || o.status === 'completed'
  const steps: TimelineStep[] = [
    { label: '已下单', time: fmtTime(o.createdAt), done: true },
    {
      label: '食堂备餐',
      time: fmtTime(o.preparedAt),
      done: !!o.preparedAt || inStatus('preparing', 'ready', 'delivering'),
    },
  ]
  if (o.dineType === 'delivery') {
    steps.push({
      label: '安排配送',
      time: fmtTime(o.deliveredAt),
      done: !!o.deliveredAt || inStatus('delivering'),
    })
    steps.push({
      label: '送达签收',
      time: fmtTime(o.verifiedAt),
      done: !!o.verifiedAt || o.status === 'completed',
    })
  } else {
    steps.push({
      label: '出餐待取',
      time: fmtTime(o.readyAt),
      done: !!o.readyAt || inStatus('ready'),
    })
    steps.push({
      label: '取餐核销',
      time: fmtTime(o.verifiedAt),
      done: !!o.verifiedAt || o.status === 'completed',
    })
  }
  return steps
})

// ---------- 食堂管理端 ----------
const dishForm = reactive({
  code: '',
  name: '',
  priceYuan: '18',
  dailyLimit: 50,
  contents: '',
  periods: ['lunch'] as MealPeriod[],
  dietTags: ['regular'] as DietRequirement[],
  allergenKeywords: '',
  chronicWarnings: '',
})
const creatingDish = ref(false)
function togglePeriod(p: MealPeriod) {
  const idx = dishForm.periods.indexOf(p)
  if (idx >= 0) dishForm.periods.splice(idx, 1)
  else dishForm.periods.push(p)
}
function toggleDiet(d: DietRequirement) {
  const idx = dishForm.dietTags.indexOf(d)
  if (idx >= 0) {
    if (dishForm.dietTags.length > 1) dishForm.dietTags.splice(idx, 1)
  } else {
    dishForm.dietTags.push(d)
  }
}
async function createDish() {
  if (!dishForm.code || !dishForm.name || !dishForm.periods.length) {
    error.value = '请填写套餐编号、名称并至少选择一个餐次'
    return
  }
  creatingDish.value = true
  error.value = ''
  try {
    await send('canteen/dishes', {
      code: dishForm.code,
      name: dishForm.name,
      priceCents: Math.round(Number(dishForm.priceYuan) * 100),
      dailyLimit: Number(dishForm.dailyLimit),
      contents: dishForm.contents,
      periods: dishForm.periods,
      dietTags: dishForm.dietTags,
      allergenKeywords: dishForm.allergenKeywords,
      chronicWarnings: dishForm.chronicWarnings,
    })
    dishForm.code = ''
    dishForm.name = ''
    dishForm.contents = ''
    dishForm.allergenKeywords = ''
    dishForm.chronicWarnings = ''
    dishForm.dietTags = ['regular']
    notice.value = '套餐已发布'
    await refresh()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '发布失败'
  } finally {
    creatingDish.value = false
  }
}
async function toggleDish(id: number, active: boolean) {
  try {
    await send(`canteen/dishes/${id}`, { active: !active }, 'PATCH')
    await refresh()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '操作失败'
  }
}
async function transition(o: CanteenOrder, action: 'prepare' | 'ready' | 'deliver' | 'complete') {
  const payload: Record<string, unknown> = { action }
  if (action === 'deliver') {
    const person = window.prompt('请输入配送员姓名')
    if (person === null) return
    payload.deliveryPerson = person
  }
  if (action === 'complete' && o.dineType !== 'delivery') {
    const code = window.prompt(`核销 ${o.orderNo}，请输入居民取餐码`)
    if (code === null) return
    payload.pickupCode = code.trim()
  }
  try {
    await send(`canteen/orders/${o.id}/transition`, payload)
    notice.value = '订单状态已更新'
    await refresh()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '状态更新失败'
  }
}

// 管理端订单筛选（订单已在前端，课程数据量下即时筛选即可）。
const filters = reactive({ date: '', dineType: '', status: '', keyword: '' })
const staffOrders = computed(() => {
  const keyword = filters.keyword.trim().toLowerCase()
  return (data.value?.orders ?? []).filter((o) => {
    if (filters.date && o.mealDate !== filters.date) return false
    if (filters.dineType && o.dineType !== filters.dineType) return false
    if (filters.status && o.status !== filters.status) return false
    if (
      keyword &&
      !o.orderNo.toLowerCase().includes(keyword) &&
      !(o.residentName ?? '').toLowerCase().includes(keyword)
    )
      return false
    return true
  })
})
function resetFilters() {
  filters.date = ''
  filters.dineType = ''
  filters.status = ''
  filters.keyword = ''
}
interface PrepItem {
  key: string
  label: string
  qty: number
  delivery: number
}
// 按“供餐日 + 餐次 + 套餐”汇总有效订单份数，供食堂集中备餐。
const prepSummary = computed<PrepItem[]>(() => {
  const map = new Map<string, PrepItem>()
  for (const o of staffOrders.value) {
    if (o.status === 'cancelled') continue
    const key = `${o.mealDate}|${o.period}|${o.dishName ?? o.dishId}`
    const label = `${o.mealDate} ${periodNames[o.period]} · ${o.dishName} ×`
    const existing = map.get(key)
    if (existing) {
      existing.qty += o.quantity
      if (o.dineType === 'delivery') existing.delivery += o.quantity
    } else {
      map.set(key, {
        key,
        label,
        qty: o.quantity,
        delivery: o.dineType === 'delivery' ? o.quantity : 0,
      })
    }
  }
  return [...map.values()].sort((a, b) => a.label.localeCompare(b.label))
})

function csvCell(value: unknown) {
  const s = value == null ? '' : String(value)
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
}
function exportCsv() {
  const header = [
    '订单号', '老人', '档案号', '供餐日期', '餐次', '套餐', '数量', '膳食要求',
    '就餐方式', '送达地址', '期望时间', '金额(元)', '支付方式', '支付状态',
    '禁忌核对', '状态', '取餐码', '配送员', '评分', '评价', '下单时间',
  ]
  const lines: unknown[][] = [header]
  for (const o of staffOrders.value) {
    lines.push([
      o.orderNo,
      o.residentName ?? '',
      'R' + String(o.residentId).padStart(4, '0'),
      o.mealDate,
      periodNames[o.period],
      o.dishName ?? '',
      o.quantity,
      dietNames[o.dietRequirement],
      dineNames[o.dineType],
      o.address,
      o.expectedTime,
      (o.amountCents / 100).toFixed(2),
      payMethodNames[o.payMethod],
      o.refunded ? '已退款' : o.paid ? '已支付' : '到店支付',
      o.checkResult === 'confirmed' ? '冲突已确认' : '校验通过',
      statusNames[o.status],
      o.pickupCode,
      o.deliveryPerson,
      o.score ?? '',
      o.review,
      fmtTime(o.createdAt),
    ])
  }
  const csv = lines.map((row) => row.map(csvCell).join(',')).join('\r\n')
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' })
  // 首字符为 U+FEFF，让 Excel 正确识别 UTF-8 中文。
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `食堂订单_${filters.date || '全部'}.csv`
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

// ---------- 订单跟踪详情与管理员代登记 ----------
const residents = computed<CanteenResident[]>(() => data.value?.residents ?? [])
const selectedOrderId = ref<number | null>(null)
const formMode = ref<'detail' | 'create'>('detail')
const selectedOrder = computed(
  () => (data.value?.orders ?? []).find((o) => o.id === selectedOrderId.value) ?? null,
)
function selectOrder(o: CanteenOrder) {
  selectedOrderId.value = o.id
  formMode.value = 'detail'
}

interface FulfillmentEvent {
  time: string
  title: string
  desc: string
  done: boolean
}
// 按原型“配送排班与履约”生成节点文案；时间取后端记录的真实履约时间戳。
function fulfillmentEvents(o: CanteenOrder): FulfillmentEvent[] {
  const dietText = dietNames[o.dietRequirement]
  const conflictText = o.checkResult === 'confirmed' ? '；膳食冲突已由订餐方确认' : ''
  const addressText = o.dineType === 'delivery' && o.address ? `，送往 ${o.address}` : ''
  const isDelivery = o.dineType === 'delivery'
  return [
    {
      time: fmtTime(o.createdAt),
      title: '已下单',
      desc: `${o.residentName ?? '老人'}预订 ${periodNames[o.period]} ${o.dishName ?? ''} ×${o.quantity}（${dietText}）${addressText}。`,
      done: true,
    },
    {
      time: fmtTime(o.preparedAt),
      title: '备餐',
      desc: `食堂接单，按${dietText}与过敏/慢病标签核对膳食禁忌${conflictText}。`,
      done: !!o.preparedAt || ['preparing', 'ready', 'delivering'].includes(o.status),
    },
    {
      time: fmtTime(o.readyAt),
      title: isDelivery ? '装盒出餐' : '出餐待取',
      desc: isDelivery ? '保温箱封装并生成配送任务，等待安排配送员。' : '备餐完成，等待居民凭取餐码核销。',
      done: !!o.readyAt || ['ready', 'delivering', 'completed'].includes(o.status),
    },
    isDelivery
      ? {
          time: fmtTime(o.deliveredAt),
          title: '配送中',
          desc: `配送员 ${o.deliveryPerson || '待指派'} 配送，老人可在页面查看进度。`,
          done: !!o.deliveredAt || ['delivering', 'completed'].includes(o.status),
        }
      : {
          time: fmtTime(o.readyAt),
          title: '等待核销',
          desc: `取餐码 ${o.pickupCode || '—'}，食堂核销后完成订单。`,
          done: o.status === 'completed',
        },
    {
      time: fmtTime(o.verifiedAt),
      title: isDelivery ? '送达签收' : '取餐完成',
      desc: isDelivery ? '上门签收完成；异常未响应时可提醒社工回访。' : '取餐核销完成，居民可对本单评价。',
      done: o.status === 'completed',
    },
  ]
}

const staffSubmitting = ref(false)
const staffAck = ref(false)
const staffForm = reactive({
  residentId: 0,
  dishId: 0,
  quantity: 1,
  mealDate: dateOffset(0),
  period: 'lunch' as MealPeriod,
  dineType: 'delivery' as DineType,
  dietRequirement: 'regular' as DietRequirement,
  expectedDateTime: '',
  address: '',
})
const staffResident = computed(() => residents.value.find((r) => r.id === staffForm.residentId))
const staffDish = computed(() => data.value?.dishes.find((d) => d.id === staffForm.dishId))
const staffConflicts = computed(() =>
  staffDish.value && staffResident.value
    ? detectConflicts(staffDish.value, staffResident.value)
    : [],
)
watch(
  () => staffForm.dishId,
  () => (staffAck.value = false),
)
watch(staffConflicts, () => (staffAck.value = false))

function openCreate() {
  formMode.value = 'create'
  staffAck.value = false
  staffForm.residentId = residents.value[0]?.id ?? 0
  staffForm.dishId = data.value?.dishes.find((d) => d.active)?.id ?? data.value?.dishes[0]?.id ?? 0
  staffForm.quantity = 1
  staffForm.mealDate = dateOffset(0)
  staffForm.period = 'lunch'
  staffForm.dineType = 'delivery'
  staffForm.dietRequirement = 'regular'
  staffForm.expectedDateTime = ''
  staffForm.address = ''
}

async function submitStaffOrder() {
  if (!staffForm.residentId) {
    error.value = '请选择订餐老人'
    return
  }
  if (!staffForm.dishId) {
    error.value = '请选择套餐'
    return
  }
  if (staffConflicts.value.length && !staffAck.value) return
  staffSubmitting.value = true
  error.value = ''
  try {
    const expectedTime = staffForm.expectedDateTime
      ? staffForm.expectedDateTime.replace('T', ' ')
      : ''
    const result = (await send('canteen/orders', {
      ...staffForm,
      expectedTime,
      confirm: staffAck.value,
      payMethod: 'offline',
    })) as { id: number; orderNo: string; pickupCode: string }
    notice.value = `已代登记订单 ${result.orderNo}，取餐码 ${result.pickupCode}`
    selectedOrderId.value = result.id
    formMode.value = 'detail'
    await refresh()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '登记失败'
  } finally {
    staffSubmitting.value = false
  }
}
</script>

<template>
  <div class="canteen">
    <div class="heading">
      <h1><Utensils :size="24" />社区食堂</h1>
      <button class="secondary" @click="refresh"><RefreshCw :size="16" />刷新</button>
    </div>

    <div class="alert" v-if="error">{{ error }} <button @click="refresh">重试</button></div>
    <div class="notice-bar" v-if="notice" role="status">
      {{ notice }}<button @click="notice = ''">知道了</button>
    </div>
    <div v-if="!data && !error">正在加载食堂数据…</div>

    <template v-if="data">
      <!-- ============ 食堂管理员 ============ -->
      <template v-if="staff">
        <section class="summary canteen-stats">
          <div><span class="bubble">单</span><div>今日订单<strong>{{ data.stats?.total ?? 0 }}</strong></div></div>
          <div><span class="bubble">堂</span><div>堂食 / 自取<strong>{{ (data.stats?.dineIn ?? 0) + (data.stats?.selfPickup ?? 0) }}</strong></div></div>
          <div><span class="bubble">配</span><div>配送上门<strong>{{ data.stats?.delivery ?? 0 }}</strong></div></div>
          <div>
            <span class="bubble">准</span>
            <div>履约准时率
              <strong>{{ data.stats?.onTimeRate == null ? '—' : data.stats.onTimeRate + '%' }}</strong>
              <small>异常单 {{ data.stats?.exceptionCount ?? 0 }}</small>
            </div>
          </div>
        </section>
        <p class="canteen-revenue">
          已完成营收 <b>¥{{ yuan(data.stats?.revenueCents ?? 0) }}</b>
          · 平均评分 <b>{{ data.stats?.avgScore ?? '—' }}</b>
          · 待处理 <b>{{ data.stats?.pending ?? 0 }}</b> 单
          <label class="date-pick">统计日期
            <input type="date" v-model="statsDate" @change="refresh" />
          </label>
        </p>

        <section class="panel canteen-block">
          <div class="toolbar">
            <h2>菜单发布</h2>
          </div>
          <div class="canteen-dish-form">
            <input v-model="dishForm.code" placeholder="套餐编号，如 SET-L-014" />
            <input v-model="dishForm.name" placeholder="套餐名称" />
            <input v-model.number="dishForm.priceYuan" type="number" min="0" step="0.5" placeholder="价格(元)" />
            <input v-model.number="dishForm.dailyLimit" type="number" min="1" placeholder="每日上限" />
            <input v-model="dishForm.contents" placeholder="套餐内容，如杂粮饭、清蒸鱼、时蔬" />
            <input v-model="dishForm.allergenKeywords" placeholder="过敏原关键词，逗号分隔，如 花生,鱼" />
            <input v-model="dishForm.chronicWarnings" placeholder="慢病提示词，如 糖尿病,高血压" />
            <div class="check-group">
              <span class="check-title">供餐餐次</span>
              <label v-for="(label, key) in periodNames" :key="'p' + key">
                <input type="checkbox" :checked="dishForm.periods.includes(key as MealPeriod)"
                  @change="togglePeriod(key as MealPeriod)" />{{ label }}
              </label>
            </div>
            <div class="check-group">
              <span class="check-title">膳食标签</span>
              <label v-for="[key, label] in dietOptions" :key="'d' + key">
                <input type="checkbox" :checked="dishForm.dietTags.includes(key as DietRequirement)"
                  @change="toggleDiet(key as DietRequirement)" />{{ label }}
              </label>
            </div>
            <button class="primary" :disabled="creatingDish" @click="createDish"><Plus :size="16" />发布套餐</button>
          </div>
          <div class="scroll">
            <table>
              <thead><tr><th>编号</th><th>套餐</th><th>餐次</th><th>价格</th><th>每日上限</th><th>禁忌标签</th><th>状态</th><th>操作</th></tr></thead>
              <tbody>
                <tr v-for="d in data.dishes" :key="d.id">
                  <td>{{ d.code }}</td>
                  <td><b>{{ d.name }}</b><br /><small>{{ d.contents }}</small></td>
                  <td>{{ d.periods.map((p) => periodNames[p]).join('、') }}</td>
                  <td>¥{{ yuan(d.priceCents) }}</td>
                  <td>{{ d.dailyLimit }}</td>
                  <td>
                    <span v-if="!d.allergenKeywords.length && !d.chronicWarnings.length">—</span>
                    <span class="tag warn" v-for="k in [...d.allergenKeywords, ...d.chronicWarnings]" :key="k">{{ k }}</span>
                  </td>
                  <td><span class="tag" :class="{ muted: !d.active }">{{ d.active ? '上架中' : '已下架' }}</span></td>
                  <td><button @click="toggleDish(d.id, d.active)">{{ d.active ? '下架' : '重新上架' }}</button></td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <section class="panel canteen-block">
          <div class="toolbar">
            <h2>订单与备餐配送 <small>{{ staffOrders.length }} 单</small></h2>
            <div class="toolbar-actions">
              <button class="primary" @click="openCreate">+ 新增登记</button>
              <button class="secondary" @click="exportCsv">导出 CSV</button>
            </div>
          </div>

          <div class="filters">
            <label>供餐日期<input type="date" v-model="filters.date" /></label>
            <label>就餐方式
              <select v-model="filters.dineType">
                <option value="">全部</option>
                <option v-for="(label, key) in dineNames" :key="key" :value="key">{{ label }}</option>
              </select>
            </label>
            <label>订单状态
              <select v-model="filters.status">
                <option value="">全部</option>
                <option v-for="(label, key) in statusNames" :key="key" :value="key">{{ label }}</option>
              </select>
            </label>
            <label class="grow">老人姓名 / 订单号<input v-model="filters.keyword" placeholder="输入关键字" /></label>
            <button class="secondary" @click="resetFilters">重置</button>
          </div>

          <div class="prep-summary">
            <b>备餐汇总</b>
            <span v-if="!prepSummary.length" class="muted">当前筛选暂无有效订单</span>
            <span v-for="s in prepSummary" :key="s.key" class="tag">
              {{ s.label }}{{ s.qty }} 份<template v-if="s.delivery"> · 配送 {{ s.delivery }}</template>
            </span>
          </div>

          <div class="scroll">
            <table class="canteen-orders">
              <thead>
                <tr><th>订单号</th><th>老人</th><th>套餐/餐次</th><th>方式</th><th>日期/期望</th><th>禁忌核对</th><th>状态</th><th>核销/配送</th><th>操作</th></tr>
              </thead>
              <tbody>
                <tr
                  v-for="o in staffOrders"
                  :key="o.id"
                  :class="{ 'row-selected': selectedOrderId === o.id }"
                  @click="selectOrder(o)"
                >
                  <td>{{ o.orderNo }}<br /><small>{{ o.quantity }} 份 · {{ payLabel(o) }}</small></td>
                  <td>{{ o.residentName }}<br /><small>R{{ String(o.residentId).padStart(4, '0') }}</small></td>
                  <td>{{ o.dishName }}<br /><small>{{ periodNames[o.period] }} · {{ dietNames[o.dietRequirement] }}</small></td>
                  <td>{{ dineNames[o.dineType] }}<br /><small v-if="o.address">{{ o.address }}</small></td>
                  <td>{{ o.mealDate }}<br /><small v-if="o.expectedTime">{{ o.expectedTime }}</small></td>
                  <td>
                    <span class="tag" :class="o.checkResult === 'confirmed' ? 'warn' : ''">
                      {{ o.checkResult === 'confirmed' ? '冲突已确认' : '校验通过' }}
                    </span>
                    <small v-for="c in o.conflicts" :key="c.keyword" class="conflict-line">{{ c.message }}</small>
                  </td>
                  <td><span class="tag" :class="{ pending: ['pending','preparing','ready','delivering'].includes(o.status), muted: o.status === 'cancelled' }">{{ statusNames[o.status] }}</span></td>
                  <td>
                    <span v-if="o.dineType !== 'delivery'">取餐码 {{ o.pickupCode || '—' }}</span>
                    <span v-else>配送员 {{ o.deliveryPerson || '待指派' }}</span>
                    <small v-if="o.score">评分 {{ '★'.repeat(o.score) }}</small>
                  </td>
                  <td class="actions-cell" @click.stop>
                    <button @click="selectOrder(o)">跟踪</button>
                    <button v-if="o.status === 'pending'" @click="transition(o, 'prepare')">开始备餐</button>
                    <button v-if="o.status === 'preparing' && o.dineType !== 'delivery'" @click="transition(o, 'ready')">出餐待取</button>
                    <button v-if="['preparing','ready'].includes(o.status) && o.dineType === 'delivery'" @click="transition(o, 'deliver')">安排配送</button>
                    <button v-if="o.status === 'ready' && o.dineType !== 'delivery'" class="primary-btn" @click="transition(o, 'complete')">核销取餐</button>
                    <button v-if="o.status === 'delivering'" class="primary-btn" @click="transition(o, 'complete')">签收完成</button>
                    <span v-if="['completed','cancelled'].includes(o.status)">—</span>
                  </td>
                </tr>
                <tr v-if="!staffOrders.length"><td colspan="9" class="empty">没有符合条件的订单</td></tr>
              </tbody>
            </table>
          </div>
        </section>

        <!-- 选中订单：左侧履约排班，右侧点餐登记表单（对齐原型图 14 底部） -->
        <div class="detail-grid">
          <section class="panel fulfill-panel">
            <div class="detail-head">
              <h2>配送排班与履约</h2>
              <small v-if="selectedOrder">
                {{ selectedOrder.orderNo }}<template v-if="selectedOrder.deliveryPerson"> · 配送员 {{ selectedOrder.deliveryPerson }}</template>
              </small>
            </div>
            <ol v-if="selectedOrder" class="fulfill-list">
              <li v-for="(e, i) in fulfillmentEvents(selectedOrder)" :key="i" :class="{ done: e.done }">
                <span class="node">{{ e.done ? '✓' : i + 1 }}</span>
                <div class="fulfill-body">
                  <div class="fulfill-line"><b>{{ e.title }}</b><time>{{ e.time || '待处理' }}</time></div>
                  <p>{{ e.desc }}</p>
                </div>
              </li>
            </ol>
            <div v-else class="empty">提交登记后，可在此查看备餐、配送与签收进度。</div>
          </section>

          <section class="panel register-panel">
            <div class="detail-head">
              <h2>点餐登记表单</h2>
              <button v-if="formMode !== 'create'" class="secondary" @click="openCreate">+ 新增</button>
            </div>

            <div v-if="formMode === 'detail' && selectedOrder" class="reg-grid">
              <div class="reg-item">
                <label>订餐老人</label>
                <div class="reg-value">{{ selectedOrder.residentName }}（{{ selectedOrder.residentCode }}）</div>
              </div>
              <div class="reg-item">
                <label>订单编号</label>
                <div class="reg-value">{{ selectedOrder.orderNo }}</div>
              </div>
              <div class="reg-item">
                <label>餐次 / 套餐</label>
                <div class="reg-value">{{ periodNames[selectedOrder.period] }} / {{ selectedOrder.dishName }} ×{{ selectedOrder.quantity }}</div>
              </div>
              <div class="reg-item">
                <label>就餐方式</label>
                <div class="reg-value">{{ dineNames[selectedOrder.dineType] }}</div>
              </div>
              <div class="reg-item">
                <label>膳食要求</label>
                <div class="reg-value">{{ dietNames[selectedOrder.dietRequirement] }}</div>
              </div>
              <div class="reg-item">
                <label>期望送达</label>
                <div class="reg-value">{{ selectedOrder.expectedTime || selectedOrder.mealDate }}</div>
              </div>
              <div class="reg-item reg-span2">
                <label>配送地址</label>
                <div class="reg-value">{{ selectedOrder.address || '—' }}</div>
              </div>
              <div class="reg-item">
                <label>订单状态</label>
                <div class="reg-value">
                  <span class="tag" :class="{ pending: !['completed','cancelled'].includes(selectedOrder.status), muted: selectedOrder.status === 'cancelled' }">
                    {{ statusNames[selectedOrder.status] }}
                  </span>
                </div>
              </div>
              <div class="reg-item">
                <label>金额 / 支付</label>
                <div class="reg-value">{{ payLabel(selectedOrder) }}</div>
              </div>
              <div class="reg-item reg-span2" v-if="selectedOrder.dineType !== 'delivery'">
                <label>取餐码</label>
                <div class="reg-value">{{ selectedOrder.pickupCode || '—' }}</div>
              </div>
              <div class="reg-item reg-span2" v-if="selectedOrder.conflicts.length">
                <label>禁忌核对</label>
                <div class="reg-value conflict-value">
                  <span v-for="c in selectedOrder.conflicts" :key="c.keyword">{{ c.message }}</span>
                  <em>结论：{{ selectedOrder.checkResult === 'confirmed' ? '冲突已确认提交' : '校验通过' }}</em>
                </div>
              </div>
            </div>

            <form v-else-if="formMode === 'create'" class="reg-form" @submit.prevent="submitStaffOrder">
              <label>订餐老人 *
                <select v-model.number="staffForm.residentId">
                  <option v-for="r in residents" :key="r.id" :value="r.id">{{ r.name }}（{{ r.code }}）</option>
                </select>
              </label>
              <label>套餐 *
                <select v-model.number="staffForm.dishId">
                  <option v-for="d in data.dishes" :key="d.id" :value="d.id">{{ d.code }} · {{ d.name }}</option>
                </select>
              </label>
              <label>餐次 *
                <select v-model="staffForm.period">
                  <option v-for="p in (data.dishes.find((d) => d.id === staffForm.dishId)?.periods ?? [])" :key="p" :value="p">{{ periodNames[p] }}</option>
                </select>
              </label>
              <label>就餐方式 *
                <select v-model="staffForm.dineType">
                  <option value="dine_in">堂食</option>
                  <option value="self_pickup">自取</option>
                  <option value="delivery">配送上门</option>
                </select>
              </label>
              <label>膳食要求
                <select v-model="staffForm.dietRequirement">
                  <option v-for="[key, label] in dietOptions" :key="key" :value="key">{{ label }}</option>
                </select>
              </label>
              <label>数量
                <input v-model.number="staffForm.quantity" type="number" min="1" max="20" />
              </label>
              <label>期望送达
                <input v-model="staffForm.expectedDateTime" type="datetime-local" />
              </label>
              <label>配送地址
                <input v-model="staffForm.address" placeholder="留空则使用老人档案地址" />
              </label>

              <div class="reg-span2 conflict-box" v-if="staffConflicts.length">
                <strong>膳食禁忌提示</strong>
                <p v-for="c in staffConflicts" :key="c.kind + c.keyword">⚠ {{ c.message }}</p>
                <label class="confirm-line">
                  <input type="checkbox" v-model="staffAck" />已知晓冲突，确认代老人提交
                </label>
              </div>

              <div class="reg-span2 form-actions">
                <button type="button" class="secondary" @click="formMode = 'detail'">取消</button>
                <button class="primary" :disabled="staffSubmitting || (staffConflicts.length > 0 && !staffAck)">
                  {{ staffConflicts.length ? '确认冲突并登记' : '提交登记' }}
                </button>
              </div>
            </form>

            <div v-else class="reg-empty">
              <p>点击上方订单的「跟踪」查看登记详情与履约进度，或直接新增一份线下登记。</p>
              <button class="primary" @click="openCreate">+ 新增登记</button>
            </div>
          </section>
        </div>
      </template>

      <!-- ============ 居民点餐 ============ -->
      <template v-else>
        <section class="panel wallet-bar">
          <div class="wallet-balance">
            <span>食堂余额</span>
            <strong>¥{{ yuan(data.account?.balanceCents ?? 0) }}</strong>
          </div>
          <button class="primary" @click="recharge">模拟充值</button>
          <details class="wallet-detail">
            <summary>收支明细（{{ txnRows.length }}）</summary>
            <table>
              <thead><tr><th>时间</th><th>类型</th><th>金额</th><th>余额</th><th>说明</th></tr></thead>
              <tbody>
                <tr v-for="t in txnRows" :key="t.id">
                  <td>{{ fmtTime(t.createdAt) }}</td>
                  <td>{{ txnTypeNames[t.type] }}</td>
                  <td :class="t.type === 'payment' ? 'money-out' : 'money-in'">
                    {{ t.type === 'payment' ? '-' : '+' }}¥{{ yuan(t.amountCents) }}
                  </td>
                  <td>¥{{ yuan(t.balanceAfterCents) }}</td>
                  <td>{{ t.note }}</td>
                </tr>
                <tr v-if="!txnRows.length"><td colspan="5" class="empty">暂无收支记录</td></tr>
              </tbody>
            </table>
          </details>
        </section>

        <section class="panel canteen-order-form">
          <h2>在线订餐</h2>
          <p class="muted-line">选择套餐、餐次和就餐方式，可提前一天预订；下单时会自动核对过敏史与慢病标签。</p>
          <div class="canteen-form-grid">
            <label>套餐
              <select v-model.number="form.dishId">
                <option v-for="d in data.dishes" :key="d.id" :value="d.id">
                  {{ d.code }} · {{ d.name }}（¥{{ yuan(d.priceCents) }}）
                </option>
              </select>
            </label>
            <label>数量<input v-model.number="form.quantity" type="number" min="1" max="20" /></label>
            <label>供餐日期<input v-model="form.mealDate" type="date" :min="data.today" /></label>
            <label>餐次
              <select v-model="form.period">
                <option v-for="p in selectedDish?.periods ?? []" :key="p" :value="p">{{ periodNames[p] }}</option>
              </select>
            </label>
            <label>就餐方式
              <select v-model="form.dineType">
                <option value="dine_in">堂食</option>
                <option value="self_pickup">自取</option>
                <option value="delivery">配送上门</option>
              </select>
            </label>
            <label>支付方式
              <select v-model="form.payMethod">
                <option value="offline">到店支付 / 记账</option>
                <option value="balance">余额支付（¥{{ yuan(data.account?.balanceCents ?? 0) }}）</option>
              </select>
            </label>
            <label>期望时间<input v-model="form.expectedTime" placeholder="如 11:30" /></label>
            <label>膳食要求
              <select v-model="form.dietRequirement">
                <option v-for="[key, label] in dietOptions" :key="key" :value="key">{{ label }}</option>
              </select>
            </label>
            <label v-if="form.dineType === 'delivery'" class="span2">送达地址
              <input v-model="form.address" placeholder="不填则使用档案中的住宅地址" />
            </label>
          </div>

          <div v-if="selectedDish" class="dish-contents">
            <b>套餐内容：</b>{{ selectedDish.contents || '—' }}
          </div>

          <div v-if="conflicts.length" class="conflict-box">
            <strong>膳食禁忌提示</strong>
            <p v-for="c in conflicts" :key="c.kind + c.keyword">⚠ {{ c.message }}</p>
            <label class="confirm-line">
              <input type="checkbox" v-model="acknowledged" />我已知晓上述冲突，确认仍要提交
            </label>
          </div>
          <div v-else class="safe-box">未发现与当前健康标签冲突的食材，可直接提交。</div>

          <div class="actions">
            <button class="primary" :disabled="submitting || (conflicts.length > 0 && !acknowledged)" @click="submitOrder">
              {{ conflicts.length ? '确认冲突并提交订单' : '提交订单' }}
            </button>
          </div>
        </section>

        <section class="panel canteen-block">
          <div class="toolbar"><h2>我的订单 <small>{{ orderRows.length }} 单</small></h2></div>
          <div class="scroll">
            <table>
              <thead><tr><th>订单号</th><th>套餐/金额</th><th>日期/方式</th><th>取餐码</th><th>禁忌核对</th><th>状态</th><th>评价</th><th>操作</th></tr></thead>
              <tbody>
                <tr v-for="o in orderRows" :key="o.id">
                  <td>{{ o.orderNo }}</td>
                  <td>{{ o.dishName }} ×{{ o.quantity }}<br /><small>{{ payLabel(o) }}</small></td>
                  <td>{{ o.mealDate }}<br /><small>{{ dineNames[o.dineType] }}</small></td>
                  <td>{{ o.dineType === 'delivery' ? '配送' : o.pickupCode }}</td>
                  <td>
                    <span class="tag" :class="o.checkResult === 'confirmed' ? 'warn' : ''">
                      {{ o.checkResult === 'confirmed' ? '冲突已确认' : '通过' }}
                    </span>
                  </td>
                  <td><span class="tag" :class="{ pending: !['completed','cancelled'].includes(o.status), muted: o.status === 'cancelled' }">{{ statusNames[o.status] }}</span></td>
                  <td>
                    <span v-if="o.score">{{ '★'.repeat(o.score) }}</span>
                    <button v-else-if="o.status === 'completed'" @click="openReview(o)">评价</button>
                    <span v-else>—</span>
                  </td>
                  <td class="actions-cell">
                    <button @click="openTimeline(o)">进度</button>
                    <button v-if="o.status === 'pending'" class="muted-btn" @click="cancelOrder(o)">取消</button>
                    <span v-else>—</span>
                  </td>
                </tr>
                <tr v-if="!orderRows.length"><td colspan="8" class="empty">还没有订单</td></tr>
              </tbody>
            </table>
          </div>
        </section>
      </template>

      <!-- 履约进度时间线（管理端与居民共用） -->
      <dialog :open="!!timelineTarget" @close="timelineTarget = null" class="timeline-dialog">
        <h2>订单进度 · {{ timelineTarget?.orderNo }}</h2>
        <p v-if="timelineTarget?.status === 'cancelled'" class="cancel-note">该订单已取消。</p>
        <ol class="timeline">
          <li v-for="(s, i) in timelineSteps" :key="i" :class="{ done: s.done }">
            <span class="dot"></span>
            <div><b>{{ s.label }}</b><small>{{ s.time || (s.done ? '已完成' : '待处理') }}</small></div>
          </li>
        </ol>
        <div class="actions">
          <button class="primary" @click="timelineTarget = null">关闭</button>
        </div>
      </dialog>

      <!-- 居民评价 -->
      <dialog :open="!!reviewTarget" @close="reviewTarget = null">
        <form @submit.prevent="submitReview">
          <h2>评价订单 {{ reviewTarget?.orderNo }}</h2>
          <label>评分
            <select v-model.number="reviewScore">
              <option :value="5">5 分 · 很满意</option>
              <option :value="4">4 分 · 满意</option>
              <option :value="3">3 分 · 一般</option>
              <option :value="2">2 分 · 较差</option>
              <option :value="1">1 分 · 很差</option>
            </select>
          </label>
          <label>评价内容<input v-model="reviewText" placeholder="口味、配送、温度等（可选）" /></label>
          <div class="actions">
            <button type="button" @click="reviewTarget = null">取消</button>
            <button class="primary">提交评价</button>
          </div>
        </form>
      </dialog>

      <p class="canteen-foot">仅供课程演示，请使用虚构数据；过敏与慢病信息仅用于下单核对，食堂端不展示完整病史。充值与支付均为模拟余额，不涉及真实资金。</p>
    </template>
  </div>
</template>

<style scoped>
.canteen .heading { display: flex; align-items: center; justify-content: space-between; }
.canteen .heading h1 { display: flex; align-items: center; gap: 10px; }
.canteen-stats { margin-top: 4px; }
.canteen-revenue { color: var(--muted); margin: -8px 2px 18px; font-size: 13px; display: flex; gap: 18px; align-items: center; }
.date-pick { margin-left: auto; display: flex; align-items: center; gap: 8px; }
.date-pick input { width: auto; margin: 0; padding: 6px 10px; }
.canteen-block { margin-bottom: 22px; }
.canteen-block h2 small { color: var(--muted); font-weight: 400; }
.toolbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.canteen-dish-form { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; padding: 18px 24px; border-bottom: 1px solid var(--line); }
.canteen-dish-form input, .filters input, .filters select { border: 1px solid #d6e0e5; border-radius: 6px; padding: 9px 11px; width: 100%; }
.check-group { display: flex; gap: 14px; align-items: center; flex-wrap: wrap; }
.check-title { color: var(--muted); font-size: 13px; }
.check-group label { display: flex; align-items: center; gap: 6px; margin: 0; }
.check-group input { width: auto; }
.canteen-dish-form .primary { grid-column: span 3; justify-self: end; }
.canteen-form-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px 18px; padding: 4px 24px 0; }
.canteen-form-grid label { display: block; font-size: 13px; color: var(--muted); }
.canteen-form-grid input, .canteen-form-grid select { margin-top: 6px; }
.span2 { grid-column: span 2; }
.dish-contents { padding: 16px 24px 0; color: #456071; }
.conflict-box { margin: 18px 24px 0; padding: 14px 16px; border-radius: 10px; background: #fff3db; border: 1px solid #f0d59a; color: #8a5a12; }
.conflict-box p { margin: 6px 0; }
.confirm-line { display: flex; align-items: center; gap: 8px; font-weight: 600; margin-top: 8px; }
.confirm-line input { width: auto; }
.safe-box { margin: 18px 24px 0; padding: 12px 16px; border-radius: 10px; background: #e5f6ef; color: #087657; }
.canteen-order-form .actions { padding: 18px 24px 22px; }
.conflict-line { display: block; color: #a76008; max-width: 180px; white-space: normal; margin-top: 4px; }
.actions-cell { white-space: nowrap; }
.actions-cell button { margin-right: 8px; color: var(--green); font-size: 13px; }
.primary-btn { font-weight: 600; }
.muted-btn { color: var(--muted); }
.tag.warn { background: #fff3db; color: #a76008; }
.tag.muted { background: #eef2f4; color: #7a8a96; }
.tag.pending { background: #e7f0ff; color: #2456c8; }
.notice-bar { background: #e2f5ef; color: #0b6b58; padding: 10px 16px; border-radius: 8px; margin-bottom: 16px; display: flex; justify-content: space-between; }
.muted-line { color: var(--muted); padding: 0 24px; }
.empty { text-align: center; color: var(--muted); padding: 18px; }
.canteen-foot { color: var(--muted); font-size: 12px; margin: 14px 4px; }

.filters { display: flex; flex-wrap: wrap; gap: 12px; align-items: flex-end; padding: 14px 24px; border-bottom: 1px solid var(--line); }
.filters label { display: flex; flex-direction: column; gap: 6px; font-size: 12px; color: var(--muted); }
.filters .grow { flex: 1; min-width: 180px; }
.filters button { padding: 9px 14px; }
.prep-summary { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; padding: 12px 24px; background: #f7faf9; border-bottom: 1px solid var(--line); }
.prep-summary b { margin-right: 4px; }
.prep-summary .tag { background: #e5f1ec; color: #0b6b58; }

.wallet-bar { display: flex; align-items: center; gap: 18px; margin-bottom: 18px; flex-wrap: wrap; }
.wallet-balance { display: flex; flex-direction: column; gap: 4px; color: var(--muted); font-size: 13px; }
.wallet-balance strong { font-size: 26px; color: #0b6b58; }
.wallet-detail { flex-basis: 100%; }
.wallet-detail summary { cursor: pointer; color: var(--green); font-size: 13px; }
.wallet-detail table { margin-top: 10px; }
.money-in { color: #087657; font-weight: 600; }
.money-out { color: #b3472f; font-weight: 600; }

.timeline-dialog { width: min(440px, 92vw); border: none; border-radius: 14px; padding: 22px 24px; }
.timeline-dialog::backdrop { background: rgba(20, 40, 36, 0.35); }
.timeline { list-style: none; margin: 18px 0; padding: 0; }
.timeline li { position: relative; padding: 0 0 18px 26px; border-left: 2px solid #dce7e2; margin-left: 7px; }
.timeline li:last-child { border-left-color: transparent; padding-bottom: 4px; }
.timeline .dot { position: absolute; left: -7px; top: 2px; width: 12px; height: 12px; border-radius: 50%; background: #c3d2cb; }
.timeline li.done .dot { background: var(--green); }
.timeline li b { display: block; }
.timeline li small { color: var(--muted); }
.cancel-note { color: #a76008; }

.toolbar-actions { display: flex; gap: 10px; align-items: center; }
tr.row-selected { background: #eef7f2; }

.detail-grid { display: grid; grid-template-columns: 1.05fr 1fr; gap: 18px; margin-bottom: 22px; }
.detail-head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; padding: 18px 24px 4px; }
.detail-head h2 { margin: 0; }
.detail-head small { color: var(--muted); }

.fulfill-list { list-style: none; margin: 8px 0 0; padding: 8px 24px 20px; }
.fulfill-list li { position: relative; display: grid; grid-template-columns: 28px 1fr; gap: 12px; padding-bottom: 18px; }
.fulfill-list li::before { content: ''; position: absolute; left: 13px; top: 26px; bottom: -2px; width: 2px; background: #e2ebe6; }
.fulfill-list li:last-child::before { display: none; }
.fulfill-list .node { width: 28px; height: 28px; border-radius: 50%; display: flex; align-items: center; justify-content: center; background: #e6edeb; color: #8aa098; font-size: 13px; font-weight: 700; z-index: 1; }
.fulfill-list li.done .node { background: var(--green); color: #fff; }
.fulfill-line { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; }
.fulfill-line time { color: var(--muted); font-size: 12px; white-space: nowrap; }
.fulfill-body p { margin: 4px 0 0; color: #5a6b76; font-size: 13px; line-height: 1.55; }

.reg-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 14px 18px; padding: 12px 24px 22px; }
.reg-item label { display: block; font-size: 12px; color: var(--muted); margin-bottom: 6px; }
.reg-value { min-height: 38px; display: flex; align-items: center; padding: 8px 12px; border: 1px solid #e2e8ec; border-radius: 6px; background: #f7f9fa; font-size: 14px; line-height: 1.5; }
.reg-span2 { grid-column: span 2; }
.conflict-value { flex-direction: column; align-items: flex-start; gap: 4px; background: #fff8ec; border-color: #f0d59a; color: #8a5a12; }
.conflict-value em { font-style: normal; font-weight: 600; }

.reg-form { display: grid; grid-template-columns: 1fr 1fr; gap: 14px 18px; padding: 12px 24px 22px; }
.reg-form label { display: flex; flex-direction: column; gap: 6px; font-size: 13px; color: var(--muted); }
.reg-form input, .reg-form select { border: 1px solid #d6e0e5; border-radius: 6px; padding: 9px 11px; width: 100%; }
.reg-form .conflict-box { margin: 0; }
.form-actions { display: flex; justify-content: flex-end; gap: 10px; }
.reg-empty { padding: 24px; text-align: center; color: var(--muted); display: flex; flex-direction: column; gap: 14px; align-items: center; }
.reg-empty p { margin: 0; }
.canteen-stats small { display: block; margin-top: 2px; color: var(--muted); font-size: 12px; font-weight: 400; }

@media (max-width: 1100px) {
  .detail-grid { grid-template-columns: 1fr; }
}
@media (max-width: 980px) {
  .canteen-dish-form, .canteen-form-grid, .reg-grid, .reg-form { grid-template-columns: 1fr; }
  .span2, .reg-span2 { grid-column: span 1; }
  .canteen-dish-form .primary { grid-column: span 1; }
}
</style>
