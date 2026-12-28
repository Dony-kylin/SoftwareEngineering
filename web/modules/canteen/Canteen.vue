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
  type CanteenData,
  type CanteenOrder,
  type DineType,
  type MealPeriod,
} from '../../../shared/canteen.ts'
import { request, send } from '../../api.ts'

const props = defineProps<{ viewer: Viewer }>()
const staff = props.viewer.permissions.includes('canteen')

const data = ref<CanteenData>()
const error = ref('')
const notice = ref('')
const filterDate = ref('')
let requestId = 0

function dateOffset(days: number) {
  return new Date(Date.now() + 8 * 3600000 + days * 86400000).toISOString().slice(0, 10)
}
filterDate.value = dateOffset(0)
const dietOptions = Object.entries(dietNames) as [keyof typeof dietNames, string][]

async function refresh() {
  const current = ++requestId
  error.value = ''
  try {
    const query = staff && filterDate.value ? '?date=' + filterDate.value : ''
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
const orderRows = computed(() =>
  staff ? (data.value?.orders ?? []) : (data.value?.myOrders ?? []),
)

// ---------- 居民点餐 ----------
const form = reactive({
  dishId: 0,
  quantity: 1,
  mealDate: dateOffset(1),
  period: 'lunch' as MealPeriod,
  dineType: 'dine_in' as DineType,
  address: '',
  expectedTime: '',
  dietRequirement: 'regular' as keyof typeof dietNames,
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
    })) as { orderNo: string; pickupCode: string }
    notice.value = `下单成功：${result.orderNo}，取餐码 ${result.pickupCode}`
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
    await send(`canteen/orders/${o.id}/cancel`)
    await refresh()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '取消失败'
  }
}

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

// ---------- 食堂管理端 ----------
const dishForm = reactive({
  code: '',
  name: '',
  priceYuan: '18',
  dailyLimit: 50,
  contents: '',
  periods: ['lunch'] as MealPeriod[],
  allergenKeywords: '',
  chronicWarnings: '',
})
const creatingDish = ref(false)
function togglePeriod(p: MealPeriod) {
  const idx = dishForm.periods.indexOf(p)
  if (idx >= 0) dishForm.periods.splice(idx, 1)
  else dishForm.periods.push(p)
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
      dietTags: ['regular'],
      allergenKeywords: dishForm.allergenKeywords,
      chronicWarnings: dishForm.chronicWarnings,
    })
    dishForm.code = ''
    dishForm.name = ''
    dishForm.contents = ''
    dishForm.allergenKeywords = ''
    dishForm.chronicWarnings = ''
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
    await refresh()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '状态更新失败'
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
          <div><span class="bubble">率</span><div>完成率<strong>{{ data.stats?.completionRate ?? 0 }}%</strong></div></div>
        </section>
        <p class="canteen-revenue">
          已完成营收 <b>¥{{ yuan(data.stats?.revenueCents ?? 0) }}</b>
          · 平均评分 <b>{{ data.stats?.avgScore ?? '—' }}</b>
          · 待处理 <b>{{ data.stats?.pending ?? 0 }}</b> 单
          <label class="date-pick">供餐日期
            <input type="date" v-model="filterDate" @change="refresh" />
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
            <div class="period-checks">
              <label v-for="(label, key) in periodNames" :key="key">
                <input type="checkbox" :checked="dishForm.periods.includes(key as MealPeriod)"
                  @change="togglePeriod(key as MealPeriod)" />{{ label }}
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
          <div class="toolbar"><h2>订单与备餐配送 <small>{{ orderRows.length }} 单</small></h2></div>
          <div class="scroll">
            <table class="canteen-orders">
              <thead>
                <tr><th>订单号</th><th>老人</th><th>套餐/餐次</th><th>方式</th><th>日期/期望</th><th>禁忌核对</th><th>状态</th><th>核销/配送</th><th>操作</th></tr>
              </thead>
              <tbody>
                <tr v-for="o in orderRows" :key="o.id">
                  <td>{{ o.orderNo }}<br /><small>{{ o.quantity }} 份</small></td>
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
                  <td class="actions-cell">
                    <button v-if="o.status === 'pending'" @click="transition(o, 'prepare')">开始备餐</button>
                    <button v-if="o.status === 'preparing' && o.dineType !== 'delivery'" @click="transition(o, 'ready')">出餐待取</button>
                    <button v-if="['preparing','ready'].includes(o.status) && o.dineType === 'delivery'" @click="transition(o, 'deliver')">安排配送</button>
                    <button v-if="o.status === 'ready' && o.dineType !== 'delivery'" class="primary-btn" @click="transition(o, 'complete')">核销取餐</button>
                    <button v-if="o.status === 'delivering'" class="primary-btn" @click="transition(o, 'complete')">签收完成</button>
                    <span v-if="['completed','cancelled'].includes(o.status)">—</span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </template>

      <!-- ============ 居民点餐 ============ -->
      <template v-else>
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
              <thead><tr><th>订单号</th><th>套餐</th><th>日期/方式</th><th>取餐码</th><th>禁忌核对</th><th>状态</th><th>评价</th><th>操作</th></tr></thead>
              <tbody>
                <tr v-for="o in orderRows" :key="o.id">
                  <td>{{ o.orderNo }}</td>
                  <td>{{ o.dishName }} ×{{ o.quantity }}<br /><small>{{ periodNames[o.period] }}</small></td>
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
                  <td>
                    <button v-if="o.status === 'pending'" class="muted-btn" @click="cancelOrder(o)">取消</button>
                    <span v-else>—</span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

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
      </template>

      <p class="canteen-foot">仅供课程演示，请使用虚构数据；过敏与慢病信息仅用于下单核对，食堂端不展示完整病史。</p>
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
.canteen-dish-form { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; padding: 18px 24px; border-bottom: 1px solid var(--line); }
.canteen-dish-form input { border: 1px solid #d6e0e5; border-radius: 6px; padding: 9px 11px; width: 100%; }
.period-checks { display: flex; gap: 16px; align-items: center; }
.period-checks label { display: flex; align-items: center; gap: 6px; margin: 0; }
.period-checks input { width: auto; }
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
.canteen-order-form .actions { padding: 0 24px 22px; }
.conflict-line { display: block; color: #a76008; max-width: 180px; white-space: normal; margin-top: 4px; }
.actions-cell { white-space: nowrap; }
.actions-cell button { margin-right: 8px; color: var(--green); font-size: 13px; }
.primary-btn { font-weight: 600; }
.muted-btn { color: var(--muted); }
.tag.warn { background: #fff3db; color: #a76008; }
.tag.muted { background: #eef2f4; color: #7a8a96; }
.notice-bar { background: #e2f5ef; color: #0b6b58; padding: 10px 16px; border-radius: 8px; margin-bottom: 16px; display: flex; justify-content: space-between; }
.muted-line { color: var(--muted); padding: 0 24px; }
.canteen-foot { color: var(--muted); font-size: 12px; margin: 14px 4px; }
@media (max-width: 980px) {
  .canteen-dish-form, .canteen-form-grid { grid-template-columns: 1fr; }
  .span2 { grid-column: span 1; }
  .canteen-dish-form .primary { grid-column: span 1; }
}
</style>
