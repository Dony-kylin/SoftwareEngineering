<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import {
  UsersRound,
  Building2,
  ContactRound,
  ChevronRight,
  Menu,
  X,
  HousePlus,
  RefreshCw,
  MapPin,
  CircleCheck,
} from '@lucide/vue'
import { api } from './api.ts'
import type { Directory, Resident } from '../shared/community.ts'
import Residents from './modules/base/Residents.vue'
import medical from './modules/medical/index.ts'
import Medical from './modules/medical/Medical.vue'
import care from './modules/care/index.ts'
import family from './modules/family/index.ts'
import canteen from './modules/canteen/index.ts'

const base = [
  { title: '居民档案', icon: UsersRound },
  { title: '住宅信息', icon: Building2 },
  { title: '医生名录', icon: ContactRound },
]
// 导航和页面标题共用模块配置，具体业务页面在下方模板中挂载。
const services = [medical, care, family, canteen]
const current = ref('居民档案')
const service = computed(() => services.find((item) => item.title === current.value))
const open = ref(false)
const data = ref<Directory>()
const error = ref('')
const loading = ref(false)
async function refresh() {
  loading.value = true
  error.value = ''
  try {
    data.value = await api.directory()
  } catch {
    error.value = '无法连接社区服务，请检查后端并重试。'
  } finally {
    loading.value = false
  }
}
function navigate(title: string) {
  current.value = title
  open.value = false
}

// 登记和审核接口都返回完整档案。新增时置顶，审核时原位替换，避免重复显示。
function updateResident(row: Resident) {
  if (!data.value) return
  const rows = data.value.residents
  const home = data.value.houses.find((h) => h.id === row.houseId)
  if (row.status === 'approved' && home?.useType === '空置') home.useType = null
  const index = rows.findIndex((resident) => resident.id === row.id)
  if (index === -1) rows.unshift(row)
  else rows[index] = row
}
onMounted(refresh)
</script>

<template>
  <div v-if="open" class="veil" @click="open = false"></div>
  <aside :class="{ open }">
    <div class="brand">
      <span class="logo"><HousePlus :size="24" /></span>邻里<span>智慧社区</span>
      <button class="mobile" aria-label="关闭导航" @click="open = false"><X /></button>
    </div>
    <nav
      v-for="group in [
        { label: '基础管理', items: base },
        { label: '社区服务', items: services },
      ]"
      :key="group.label"
    >
      <h2>{{ group.label }}</h2>
      <button
        v-for="item in group.items"
        :key="item.title"
        :class="{ active: current === item.title }"
        @click="navigate(item.title)"
      >
        <component :is="item.icon" :size="19" />{{ item.title }}
      </button>
    </nav>
    <div class="location"><MapPin :size="17" />青禾社区 · 演示环境</div>
  </aside>
  <section class="workspace">
    <header>
      <button class="mobile" aria-label="展开导航" @click="open = true"><Menu /></button>
      <span>{{ service ? '社区服务' : '基础管理' }}</span><ChevronRight :size="15" /><strong>{{
        current
      }}</strong>
      <span class="spacer"></span>
      <button
        class="refresh"
        title="刷新数据"
        aria-label="刷新数据"
        :disabled="loading"
        @click="refresh"
      >
        <RefreshCw :size="16" />
      </button>
      <span class="avatar">管</span><strong class="role">社区管理员</strong>
    </header>
    <main>
      <div class="alert" role="alert" v-if="error">
        {{ error }} <button @click="refresh">重试</button>
      </div>
      <div v-if="loading && !data">正在加载社区数据…</div>
      <template v-if="data">
        <Residents v-if="current === '居民档案'" :directory="data" @saved="updateResident" />
        <Medical v-else-if="current === medical.title" :directory="data" @profile-saved="refresh" />
        <template v-else-if="service">
          <div class="heading">
            <h1>{{ current }}</h1>
            <span class="tag pending">规划中</span>
          </div>
          <section class="panel plan">
            <h2>业务流程</h2>
            <ol>
              <li v-for="step in service.steps" :key="step">{{ step }}</li>
            </ol>
            <p>{{ service.note }}</p>
            <p>
              <CircleCheck :size="16" />已通过审核的居民共
              {{ data.residents.filter((r) => r.status === 'approved').length }}
              人，可用于后续业务联调。
            </p>
          </section>
        </template>
        <template v-else>
          <div class="heading">
            <h1>{{ current }}</h1>
          </div>
          <section class="panel scroll">
            <table v-if="current === '住宅信息'">
              <thead>
                <tr>
                  <th>住宅编号</th>
                  <th>社区 / 网格</th>
                  <th>住宅地址</th>
                  <th>楼层</th>
                  <th>面积（㎡）</th>
                  <th>使用情况</th>
                  <th>已入档人数</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="house in data.houses" :key="house.id">
                  <td>H{{ String(house.id).padStart(4, '0') }}</td>
                  <td>{{ house.community || '待补录' }}<br />{{ house.grid || '—' }}</td>
                  <td>{{ house.estate }}<br v-if="house.estate" />{{ house.address }}</td>
                  <td>{{ house.floor ?? '—' }}</td>
                  <td>{{ house.areaM2?.toFixed(1) ?? '—' }}</td>
                  <td>{{ house.useType || '待核实' }}</td>
                  <td>
                    {{
                      data.residents.filter(
                        (r) => r.houseId === house.id && r.status === 'approved',
                      ).length
                    }}
                  </td>
                </tr>
              </tbody>
            </table>
            <table v-else>
              <thead>
                <tr>
                  <th>医生编号</th>
                  <th>姓名</th>
                  <th>科室</th>
                  <th>职称</th>
                  <th>执业机构</th>
                  <th>专业方向</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="doctor in data.doctors" :key="doctor.id">
                  <td>D{{ String(doctor.id).padStart(4, '0') }}</td>
                  <td>{{ doctor.name }}</td>
                  <td>{{ doctor.department }}</td>
                  <td>{{ doctor.title || '—' }}</td>
                  <td>{{ doctor.institution || '—' }}</td>
                  <td>{{ doctor.specialty || '—' }}</td>
                </tr>
              </tbody>
            </table>
          </section>
        </template>
      </template>
    </main>
  </section>
</template>
