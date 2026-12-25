<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import {
  CalendarPlus,
  Syringe,
  ClipboardPlus,
  CalendarDays,
  Plus,
  ChevronRight,
  ClipboardList,
  Bell,
  Search,
  PackagePlus,
} from '@lucide/vue'
import type { Viewer } from '../../../shared/access.ts'
import type { ScopedDirectory } from '../../../shared/community.ts'
import { type Booking, type MedicalData, ticket, screeningNames } from '../../../shared/medical.ts'
import { loadMedical, remaining, status, type Action } from './model.ts'
import MedicalDialog from './MedicalDialog.vue'
import './medical.css'

const props = defineProps<{ directory: ScopedDirectory; viewer: Viewer }>()
const canBook = props.viewer.permissions.includes('booking')
const clinical = props.viewer.permissions.includes('clinical')
const pharmacy = props.viewer.permissions.includes('pharmacy')
const emit = defineEmits<{ profileSaved: [] }>()
const tabs = (['门诊工作台', '疫苗接种', '健康档案', '药房管理'] as const).filter((t) =>
  t === '药房管理' ? pharmacy : canBook || clinical,
)
const tab = ref<(typeof tabs)[number]>(tabs[0])
const vaccine = computed(() => tab.value === '疫苗接种')
const data = ref<MedicalData>()
const error = ref('')
const notice = ref('')
const action = ref<Action>()
const resumeBooking = ref<Action>()
const search = ref('')
const filter = ref('全部')
const doctor = ref(0)
// 保存当前居民编号，在档案、挂号和接种页面之间沿用选择。0 表示尚未选中。
const selected = ref(0)
const residents = computed(() => props.directory.residents.filter((r) => r.status === 'approved'))
const resident = (id: number) => props.directory.residents.find((r) => r.id === id)
const profile = computed(() => data.value?.profiles.find((p) => p.residentId === selected.value))
const resource = (b: Booking) =>
  b.doctorId
    ? props.directory.doctors.find((d) => d.id === b.doctorId)?.name
    : data.value?.vaccines.find((v) => v.id === b.vaccineId)?.name

// 两类预约共用队列。“今日”展示当天所有状态，“待处理”只展示尚未过期的预约。
const queue = computed(
  () =>
    data.value?.bookings.filter(
      (b) =>
        Boolean(b.vaccineId) === vaccine.value &&
        (vaccine.value || !doctor.value || b.doctorId === doctor.value) &&
        (filter.value === '全部' ||
          (filter.value === '待处理'
            ? b.status === 'booked' && b.day >= data.value!.today
            : b.day === data.value!.today)) &&
        [ticket(b), resident(b.residentId)?.name, resource(b)].some((s) =>
          s?.includes(search.value.trim()),
        ),
    ) ?? [],
)
const history = computed(
  () =>
    data.value?.bookings.filter(
      (b) => b.residentId === selected.value && b.status !== 'cancelled',
    ) ?? [],
)

// 按挂号编号建立病历索引，健康档案、复诊提醒和药师复核共用这份映射。
const visits = computed(() => new Map(data.value?.visits.map((v) => [v.bookingId, v])))
const visit = (id: number) => visits.value.get(id)
const reminders = computed(() => {
  const state = data.value
  if (!state) return []
  return state.bookings
    .flatMap((row) => {
      const day = visit(row.id)?.revisitDate
      return day && day >= state.today ? [{ row, day }] : []
    })
    .sort((a, b) => a.day.localeCompare(b.day))
})
const pendingRx = computed(
  () =>
    data.value?.bookings.filter((b) => visit(b.id)?.drugs.length && !visit(b.id)?.pharmacist) ?? [],
)

// 手动刷新、轮询和保存后的刷新可能重叠。仅最近发出的请求可以更新数据或错误提示。
let requestId = 0
async function refresh() {
  const current = ++requestId
  error.value = ''
  try {
    const latest = await loadMedical()
    if (current !== requestId) return
    data.value = latest
    if (!residents.value.some((r) => r.id === selected.value))
      selected.value = residents.value[0]?.id ?? 0
  } catch (e) {
    if (current !== requestId) return
    error.value = e instanceof Error ? e.message : '加载失败'
  }
}
watch(() => props.directory, refresh, { immediate: true })
// 同一后端的其他窗口可能已经挂号或完成接诊。编辑时不替换表单数据。
const timer = setInterval(() => {
  if (!document.hidden && !action.value) void refresh()
}, 30000)
onUnmounted(() => clearInterval(timer))
function clearFilters() {
  filter.value = '全部'
  doctor.value = 0
  search.value = ''
}
watch(tab, clearFilters)
function switchTab(item: (typeof tabs)[number]) {
  tab.value = item
  notice.value = ''
}

// 从疫苗预约转去补录档案时，暂存居民和疫苗编号。退出编辑后重新打开预约弹窗。
function editBeforeBooking(id: number, resourceId: number) {
  selected.value = id
  resumeBooking.value = { type: '疫苗预约', resourceId }
  open({ type: '编辑健康档案' })
}
function closeDialog() {
  action.value = resumeBooking.value
  resumeBooking.value = undefined
}
function open(a: Action) {
  notice.value = ''
  if ('row' in a) selected.value = a.row.residentId
  action.value = a
}
function details(row: Booking) {
  open({ type: row.vaccineId ? '接种凭证' : row.status === 'done' ? '门诊病历' : '挂号凭证', row })
}
function archive(id: number) {
  selected.value = id
  tab.value = '健康档案'
}

// 先刷新医疗数据，再按返回的挂号编号展示新凭证或归档病历，避免读取旧状态。
async function saved(message: string, residentId: number, bookingId?: number) {
  const previous = action.value?.type
  action.value = undefined
  selected.value = residentId
  if (previous === '预约挂号' || previous === '疫苗预约') {
    tab.value = previous === '疫苗预约' ? '疫苗接种' : '门诊工作台'
    clearFilters()
  }
  if (previous === '接诊' || previous === '登记接种') clearFilters()
  await refresh()
  if (previous === '编辑健康档案') emit('profileSaved')
  if (resumeBooking.value) closeDialog()
  if (bookingId) {
    const row = data.value?.bookings.find((b) => b.id === bookingId)
    if (row) details(row)
  }
  notice.value = message
}
</script>
<template>
  <div class="med">
    <div class="heading">
      <h1>社区医疗</h1>
      <div class="med-buttons" v-if="data && canBook">
        <button
          class="secondary"
          :disabled="!residents.length"
          @click="open({ type: '疫苗预约', resourceId: data.vaccines[0]?.id })"
        >
          <Syringe :size="17" />疫苗预约
        </button>
        <button
          class="primary"
          :disabled="!residents.length || !directory.doctors.length"
          @click="open({ type: '预约挂号', resourceId: directory.doctors[0]?.id })"
        >
          <CalendarPlus :size="17" />预约挂号
        </button>
      </div>
    </div>
    <div class="alert" v-if="error" role="alert">
      {{ error }} <button @click="refresh">重试</button>
    </div>
    <div v-if="!data && !error">正在加载医疗数据…</div>
    <template v-if="data">
      <div class="med-tabs">
        <button
          v-for="item in tabs"
          :key="item"
          :aria-pressed="tab === item"
          @click="switchTab(item)"
        >
          {{ item }}
        </button>
      </div>
      <div class="med-feedback" v-if="notice" role="status">
        {{ notice }} <button @click="notice = ''">知道了</button>
      </div>
      <p v-if="!residents.length && (clinical || canBook)" class="alert">
        请先在居民档案中审核居民。
      </p>

      <template v-if="tab === '门诊工作台' || vaccine">
        <div class="med-line" v-if="canBook">
          <h2>{{ vaccine ? '接种号源' : '今日出诊' }}</h2>
          <span><CalendarDays :size="15" />{{ data.today }}</span>
        </div>
        <div v-if="canBook" class="med-cards" :class="{ two: vaccine }">
          <template v-if="!vaccine">
            <button
              v-for="d in directory.doctors"
              :key="d.id"
              class="med-card panel"
              :disabled="!residents.length"
              @click="open({ type: '预约挂号', resourceId: d.id })"
            >
              <span class="med-face" :class="'tone' + (d.id % 4)">{{ d.name[0] }}</span>
              <div>
                <b>{{ d.name }}</b> <span>{{ d.department }} {{ d.title }}</span>
                <p>
                  现场余号 <strong>{{ remaining(data, false, d.id, data.today, '现场') }}</strong>
                </p>
              </div>
              <ChevronRight :size="18" />
            </button>
          </template>
          <template v-else>
            <button
              v-for="v in data.vaccines"
              :key="v.id"
              class="med-card panel"
              :disabled="!residents.length"
              @click="open({ type: '疫苗预约', resourceId: v.id })"
            >
              <span class="med-face tone1"><Syringe /></span>
              <div>
                <b>{{ v.name }}</b> <span>{{ v.minAge }}–{{ v.maxAge }} 岁</span>
                <p>
                  剩余 {{ v.stock }} 份 · 现场余号
                  {{ remaining(data, true, v.id, data.today, '现场') }}
                </p>
              </div>
              <ChevronRight :size="18" />
            </button>
          </template>
        </div>
        <div v-if="!vaccine && reminders.length" class="med-reminders">
          <Bell :size="16" /> <span>复诊提醒</span>
          <button v-for="{ row, day } in reminders" :key="row.id" @click="details(row)">
            {{ resident(row.residentId)?.name }} · {{ day }}
          </button>
        </div>
        <section class="panel">
          <div class="med-line med-filter">
            <h2>
              {{ vaccine ? '接种预约' : '门诊队列' }} <small>{{ queue.length }} 条</small>
            </h2>
            <select v-model="filter" aria-label="队列范围">
              <option>全部</option>
              <option>今日</option>
              <option>待处理</option>
            </select>
            <select v-if="!vaccine" v-model="doctor" aria-label="医生筛选">
              <option :value="0">全部医生</option>
              <option v-for="d in directory.doctors" :key="d.id" :value="d.id">{{ d.name }}</option>
            </select>
            <label class="search"
              ><Search :size="16" /><input
                type="search"
                placeholder="姓名或凭证号"
                v-model="search"
                aria-label="搜索预约"
            /></label>
          </div>
          <div class="scroll">
            <table class="med-queue">
              <thead>
                <tr>
                  <th>凭证号</th>
                  <th>居民</th>
                  <th>{{ vaccine ? '疫苗' : '医生' }}</th>
                  <th>预约时段</th>
                  <th>状态</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="b in queue" :key="b.id">
                  <td>
                    <button @click="details(b)">{{ ticket(b) }}</button>
                  </td>
                  <td>
                    <button @click="archive(b.residentId)">
                      {{ resident(b.residentId)?.name }}
                    </button>
                  </td>
                  <td>{{ resource(b) }}</td>
                  <td>{{ b.day }} · {{ b.period }}</td>
                  <td>
                    <span
                      class="tag"
                      :class="{ pending: b.status === 'booked', muted: b.status === 'cancelled' }"
                      >{{ status(b, data.today) }}</span
                    >
                  </td>
                  <td>
                    <div class="med-buttons">
                      <button
                        v-if="clinical && b.status === 'booked' && b.day === data.today"
                        @click="open({ type: vaccine ? '登记接种' : '接诊', row: b })"
                      >
                        {{ vaccine ? '登记接种' : '接诊' }}
                      </button>
                      <button v-else @click="details(b)">
                        {{ b.status === 'done' && !vaccine ? '查看病历' : '查看凭证' }}
                      </button>
                      <button
                        v-if="canBook && b.status === 'booked'"
                        class="muted"
                        @click="open({ type: '取消预约', row: b })"
                      >
                        取消
                      </button>
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <div v-if="!queue.length" class="med-empty">
            <ClipboardList :size="32" /><b>{{
              search || doctor || filter !== '全部'
                ? '没有符合条件的预约'
                : vaccine
                  ? '暂无接种预约'
                  : '暂无门诊挂号'
            }}</b>
            <button v-if="search || doctor || filter !== '全部'" @click="clearFilters">
              清空筛选
            </button>
            <span v-else-if="canBook"
              >选择上方{{ vaccine ? '疫苗' : '医生' }}，为已入档居民预约。</span
            >
          </div>
        </section>
      </template>

      <template v-else-if="tab === '健康档案' && selected">
        <section class="panel med-block">
          <div class="med-line">
            <select v-model="selected" aria-label="选择居民">
              <option v-for="r in residents" :value="r.id" :key="r.id">
                {{ r.name }} · R{{ String(r.id).padStart(4, '0') }}
              </option>
            </select>
            <button v-if="clinical" class="secondary" @click="open({ type: '编辑健康档案' })">
              <ClipboardPlus :size="16" />编辑健康档案
            </button>
          </div>
          <dl class="med-info">
            <dt>出生日期</dt>
            <dd>{{ profile?.birthDate || '未填写' }}</dd>
            <dt>接种禁忌</dt>
            <dd>{{ screeningNames[profile?.screening ?? 'unknown'] }}</dd>
            <dt>过敏史</dt>
            <dd>{{ profile?.allergies || '未填写' }}</dd>
            <dt>慢病标签</dt>
            <dd>{{ profile?.chronic || '未填写' }}</dd>
            <dt>既往史</dt>
            <dd>{{ profile?.history || '未填写' }}</dd>
          </dl>
        </section>
        <section class="panel med-block">
          <h2>就诊与接种记录</h2>
          <p v-if="!history.length">该居民还没有预约或就诊记录。</p>
          <button class="med-record" v-for="b in history" :key="b.id" @click="details(b)">
            <span>{{ b.day }} · {{ b.period }}</span>
            <b>{{ resource(b) }} {{ b.doctorId ? '门诊' : '' }}</b>
            <span>{{ status(b, data.today) }}</span>
            <span v-if="visit(b.id)?.revisitDate">复诊 {{ visit(b.id)?.revisitDate }}</span>
            <ChevronRight :size="17" />
          </button>
        </section>
      </template>

      <template v-else-if="tab === '药房管理'">
        <section class="panel med-block">
          <h2>
            待复核处方 <small>{{ pendingRx.length }} 张</small>
          </h2>
          <p v-if="!pendingRx.length">当前没有需要复核的处方。</p>
          <button class="med-record" v-for="b in pendingRx" :key="b.id" @click="details(b)">
            <span>{{ ticket(b) }}</span><b>{{
              resident(b.residentId)?.name ?? '居民 R' + b.residentId
            }}</b
            ><span>{{ resource(b) }} 医生 · {{ b.day }}</span
            >查看处方<ChevronRight :size="17" />
          </button>
        </section>
        <section class="panel">
          <div class="med-line med-filter">
            <h2>药品与疫苗库存</h2>
            <button class="secondary" @click="open({ type: '登记药品', kind: 'drug', id: null })">
              <Plus :size="16" />登记药品
            </button>
          </div>
          <div class="scroll">
            <table>
              <thead>
                <tr>
                  <th>名称</th>
                  <th>规格 / 类别</th>
                  <th>可用库存</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="item in [...data.drugs, ...data.vaccines]"
                  :key="item.name + item.id + ('spec' in item ? item.spec : '疫苗')"
                >
                  <td>{{ item.name }}</td>
                  <td>{{ 'spec' in item ? item.spec : '疫苗' }}</td>
                  <td>{{ item.stock }}</td>
                  <td>
                    <button
                      @click="
                        open({
                          type: '补货',
                          kind: 'spec' in item ? 'drug' : 'vaccine',
                          id: item.id,
                        })
                      "
                    >
                      <PackagePlus :size="16" />补货
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </template>
      <p class="med-foot">仅供课程演示，请使用虚构资料。药品、疫苗与适用年龄均为模拟数据。</p>
    </template>
    <MedicalDialog
      v-if="action && data"
      :action="action"
      :viewer="viewer"
      :data="data"
      :doctors="directory.doctors"
      :residents="residents"
      :selected="selected"
      @close="closeDialog"
      @saved="saved"
      @edit="editBeforeBooking"
      :key="action.type"
    />
  </div>
</template>
