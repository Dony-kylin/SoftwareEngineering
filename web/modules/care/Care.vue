<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import {
  BedDouble,
  ClipboardList,
  ClipboardPlus,
  Plus,
  Search,
  UserRoundCheck,
  UsersRound,
} from '@lucide/vue'
import type { ScopedDirectory } from '../../../shared/community.ts'
import {
  ageAt,
  applicationCode,
  bedCode,
  bedLabel,
  bedStatusNames,
  beijingDate,
  type Application,
} from '../../../shared/care.ts'
import { loadCare, type Action } from './model.ts'
import CareDialog from './CareDialog.vue'
import './care.css'

const props = defineProps<{ directory: ScopedDirectory }>()
const data = ref<Awaited<ReturnType<typeof loadCare>>>()
const error = ref('')
const notice = ref('')
const action = ref<Action>()
const search = ref('')
const tab = ref<'all' | 'pending' | 'approved' | 'admitted' | 'discharged' | 'rejected'>('all')
const tabs = [
  { value: 'all', label: '全部申请' },
  { value: 'pending', label: '待评估' },
  { value: 'approved', label: '已通过' },
  { value: 'admitted', label: '已入住' },
  { value: 'discharged', label: '已退住' },
  { value: 'rejected', label: '未通过' },
] as const

const residents = computed(() => props.directory.residents.filter((r) => r.status === 'approved'))
const available = computed(() => {
  const active = new Set(
    (data.value?.applications ?? [])
      .filter((row) => ['pending', 'approved', 'admitted'].includes(row.status))
      .map((row) => row.residentId),
  )
  return residents.value.filter((r) => !active.has(r.id))
})
const resident = (id: number) => props.directory.residents.find((r) => r.id === id)
const bed = (id: number | null) => data.value?.beds.find((b) => b.id === id)
const bedName = (id: number | null) => {
  const item = bed(id)
  return item ? bedLabel(item) : '待分配'
}
// 预约床位按约束不写 resident_id，需要在申请单里找到预留人。
const reservedLabel = (bedId: number) => {
  const row = data.value?.applications.find(
    (item) => item.status === 'approved' && item.bedId === bedId,
  )
  if (!row) return ''
  const name = resident(row.residentId)?.name ?? '居民 R' + row.residentId
  return '预留：' + applicationCode(row) + ' · ' + name
}
const freeBeds = computed(() => data.value?.beds.filter((b) => b.status === 'free').length ?? 0)
const count = (status: Application['status']) =>
  data.value?.applications.filter((row) => row.status === status).length ?? 0

// 申请队列按状态页签筛选，搜索同时匹配申请编号、居民姓名和照护需求。
const rows = computed(
  () =>
    data.value?.applications.filter(
      (row) =>
        (tab.value === 'all' || row.status === tab.value) &&
        [
          applicationCode(row),
          resident(row.residentId)?.name ?? '',
          row.careNeed,
          row.careLevel,
        ].some((text) => text.includes(search.value.trim())),
    ) ?? [],
)
const stage = (row: Application) => {
  if (row.status === 'pending') return '待评估'
  if (row.status === 'approved') return row.bedId === null ? '待分配床位' : '已预留床位'
  if (row.status === 'admitted') return '在住'
  if (row.status === 'discharged') return '已退住'
  return '未通过'
}
const assessment = (row: Application) =>
  row.status === 'pending' ? '待评估' : row.status === 'rejected' ? '未通过' : '评估通过'
const date = (value: string | null) => (value ? beijingDate(value) : '—')

let requestId = 0
async function refresh() {
  const current = ++requestId
  error.value = ''
  try {
    const latest = await loadCare()
    if (current === requestId) data.value = latest
  } catch (e) {
    if (current === requestId) error.value = e instanceof Error ? e.message : '加载失败'
  }
}
watch(() => props.directory, refresh, { immediate: true })
// 同一后端的其他窗口可能已经办理入住。弹窗打开时不打断正在填写的表单。
const timer = setInterval(() => {
  if (!document.hidden && !action.value) void refresh()
}, 30000)
let noticeTimer: ReturnType<typeof setTimeout>
onUnmounted(() => {
  clearInterval(timer)
  clearTimeout(noticeTimer)
})
function open(next: Action) {
  notice.value = ''
  action.value = next
}
async function saved(message: string) {
  action.value = undefined
  await refresh()
  notice.value = message
  clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => (notice.value = ''), 3000)
}
</script>

<template>
  <div class="care">
    <div class="heading">
      <h1>颐养床位</h1>
      <div class="care-buttons">
        <button class="secondary" @click="open({ type: '新增床位' })">
          <Plus :size="17" />新增床位
        </button>
        <button class="primary" :disabled="!available.length" @click="open({ type: '登记申请' })">
          <ClipboardPlus :size="17" />登记申请
        </button>
      </div>
    </div>
    <div class="alert" v-if="error" role="alert">
      {{ error }} <button @click="refresh">重试</button>
    </div>
    <div v-if="!data && !error">正在加载颐养床位…</div>
    <template v-if="data">
      <section class="summary">
        <div
          v-for="item in [
            { label: '待评估', count: count('pending'), icon: ClipboardList, unit: '条' },
            { label: '评估通过', count: count('approved'), icon: UserRoundCheck, unit: '条' },
            { label: '在住老人', count: count('admitted'), icon: UsersRound, unit: '人' },
            { label: '可用床位', count: freeBeds, icon: BedDouble, unit: '张' },
          ]"
          :key="item.label"
        >
          <span class="bubble"><component :is="item.icon" :size="23" /></span>
          <div>
            {{ item.label
            }}<strong
              >{{ item.count }}<small>{{ item.unit }}</small></strong
            >
          </div>
        </div>
      </section>
      <div class="care-feedback" v-if="notice" role="status">
        {{ notice }} <button @click="notice = ''">知道了</button>
      </div>
      <section class="panel">
        <div class="toolbar">
          <div class="tabs">
            <button
              v-for="item in tabs"
              :key="item.value"
              :class="{ chosen: tab === item.value }"
              @click="tab = item.value"
            >
              {{ item.label
              }}<span v-if="item.value === 'pending' && count('pending')">{{
                count('pending')
              }}</span>
              <span v-else-if="item.value === 'rejected' && count('rejected')">{{
                count('rejected')
              }}</span>
            </button>
          </div>
          <label class="search">
            <Search :size="17" />
            <input
              v-model="search"
              type="search"
              aria-label="搜索申请"
              placeholder="申请编号、姓名或需求"
            />
          </label>
        </div>
        <div class="scroll">
          <table class="care-applications">
            <thead>
              <tr>
                <th>申请编号</th>
                <th>申请人</th>
                <th>年龄</th>
                <th>护理等级</th>
                <th>申请床位</th>
                <th>提交日期</th>
                <th>评估状态</th>
                <th>当前环节</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in rows" :key="row.id">
                <td>{{ applicationCode(row) }}</td>
                <td>
                  <button class="care-name" @click="open({ type: '查看申请', row })">
                    {{ resident(row.residentId)?.name ?? '居民 R' + row.residentId }}
                  </button>
                </td>
                <td>
                  {{ ageAt(resident(row.residentId)?.birthDate, data.today) ?? '—' }}
                </td>
                <td>{{ row.careLevel }}</td>
                <td>{{ row.status === 'rejected' ? '—' : bedName(row.bedId) }}</td>
                <td>{{ date(row.createdAt) }}</td>
                <td>
                  <span
                    class="tag"
                    :class="
                      row.status === 'rejected'
                        ? 'rejected'
                        : row.status === 'pending'
                          ? 'pending'
                          : 'approved'
                    "
                    >{{ assessment(row) }}</span
                  >
                </td>
                <td>
                  <span class="tag" :class="row.status">{{ stage(row) }}</span>
                </td>
                <td>
                  <div class="care-actions">
                    <button
                      v-if="row.status === 'pending'"
                      class="link"
                      @click="open({ type: '评估', row })"
                    >
                      评估
                    </button>
                    <template v-else-if="row.status === 'approved'">
                      <button class="link" @click="open({ type: '办理入住', row })">
                        办理入住
                      </button>
                      <button class="link muted-link" @click="open({ type: '退回评估', row })">
                        退回
                      </button>
                    </template>
                    <template v-else-if="row.status === 'admitted'">
                      <button class="link" @click="open({ type: '照护记录', row })">照护</button>
                      <button class="link" @click="open({ type: '转床', row })">转床</button>
                      <button class="link danger-link" @click="open({ type: '退住', row })">
                        退住
                      </button>
                    </template>
                    <button v-else class="link" @click="open({ type: '查看申请', row })">
                      详情
                    </button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div v-if="!rows.length" class="care-empty">
          <ClipboardList :size="32" />
          <b>{{ search ? '没有符合条件的申请' : '当前没有床位申请' }}</b>
          <button v-if="search" @click="search = ''">清空搜索</button>
          <span v-else>点击右上角“登记申请”，为已入档居民提交床位需求。</span>
        </div>
      </section>
      <section class="panel care-bed-panel">
        <div class="care-line">
          <h2>
            床位总览 <small>{{ data.beds.length }} 张 · 空闲 {{ freeBeds }} 张</small>
          </h2>
        </div>
        <div class="scroll">
          <table class="care-beds">
            <thead>
              <tr>
                <th>床位</th>
                <th>位置</th>
                <th>类型</th>
                <th>护理等级</th>
                <th>月收费</th>
                <th>使用状态</th>
                <th>在住居民</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="item in data.beds" :key="item.id">
                <td>{{ bedCode(item) }}</td>
                <td>{{ item.floor }} 层 {{ item.room }} 室 {{ item.bedNo }} 床</td>
                <td>{{ item.bedType }} · {{ item.roomType }}</td>
                <td>{{ item.careLevel }}</td>
                <td>{{ item.feeMonth.toFixed(0) }} 元</td>
                <td>
                  <span class="tag" :class="item.status">{{ bedStatusNames[item.status] }}</span>
                </td>
                <td>
                  {{
                    item.residentId
                      ? (resident(item.residentId)?.name ?? '居民 R' + item.residentId)
                      : reservedLabel(item.id) || '—'
                  }}
                </td>
                <td>
                  <button
                    v-if="item.status === 'free' || item.status === 'maintenance'"
                    class="link"
                    @click="open({ type: '床位状态', row: item })"
                  >
                    {{ item.status === 'free' ? '登记维修' : '恢复空闲' }}
                  </button>
                  <span v-else class="care-muted">—</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
      <p class="care-foot">仅供课程演示，请使用虚构资料。床位、收费与护理等级均为模拟数据。</p>
    </template>
    <CareDialog
      v-if="action && data"
      :key="action.type + ('row' in action ? '-' + action.row.id : '')"
      :action="action"
      :data="data"
      :residents="residents"
      @close="action = undefined"
      @saved="saved"
    />
  </div>
</template>
