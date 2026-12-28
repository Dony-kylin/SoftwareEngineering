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
  ShieldCheck,
  LogOut,
  KeyRound,
} from '@lucide/vue'
import { api, send } from './api.ts'
import type { Viewer, Permission } from '../shared/access.ts'
import Accounts from './modules/base/Accounts.vue'
import type { ScopedDirectory, Resident } from '../shared/community.ts'
import Residents from './modules/base/Residents.vue'
import medical from './modules/medical/index.ts'
import Medical from './modules/medical/Medical.vue'
import care from './modules/care/index.ts'
import Care from './modules/care/Care.vue'
import careSelf from './modules/care/self.ts'
import CareSelf from './modules/care/CareSelf.vue'
import careNurse from './modules/care/nurse.ts'
import CareNurse from './modules/care/CareNurse.vue'
import family from './modules/family/index.ts'
import canteen from './modules/canteen/index.ts'
import Canteen from './modules/canteen/Canteen.vue'

const props = defineProps<{ viewer: Viewer }>()
const emit = defineEmits<{ logout: [] }>()
const can = (permission: Permission) => props.viewer.permissions.includes(permission)
const base = [
  { title: '居民档案', icon: UsersRound },
  { title: '住宅信息', icon: Building2 },
  { title: '医生名录', icon: ContactRound },
]
// 导航和页面标题共用模块配置，具体业务页面在下方模板中挂载。
const services = [
  { ...medical, permission: 'medical' },
  { ...care, permission: 'care' },
  { ...family, permission: 'family' },
  { ...canteen, permission: 'canteen' },
] as const
// 食堂同时面向食堂管理员（canteen 权限）和订餐居民（resident 角色）；
// 颐养另有居民自助端与护理员端，按角色追加。
const available = [
  ...services.filter(
    (item) =>
      can(item.permission) ||
      (item.title === canteen.title && props.viewer.role === 'resident'),
  ),
  ...(props.viewer.role === 'resident' ? [{ ...careSelf }] : []),
  ...(props.viewer.role === 'nurse' ? [{ ...careNurse }] : []),
]
const groups = [
  { label: '基础管理', items: can('directory') ? base : [] },
  { label: '社区服务', items: available },
  { label: '系统管理', items: can('accounts') ? [{ title: '账号与权限', icon: ShieldCheck }] : [] },
].filter((g) => g.items.length)
const current = ref(groups[0]?.items[0].title ?? '暂无权限')
const passwordForm = ref<HTMLDialogElement>()
const currentPassword = ref(''),
  password = ref(''),
  confirm = ref(''),
  failure = ref(''),
  saving = ref(false)
async function changePassword() {
  if (password.value !== confirm.value) {
    failure.value = '两次输入的密码不一致'
    return
  }
  saving.value = true
  try {
    await send('auth/password', {
      currentPassword: currentPassword.value,
      password: password.value,
    })
    passwordForm.value?.close()
    window.alert('密码已修改，其他会话已退出。')
  } catch (e) {
    failure.value = (e as Error).message
  } finally {
    saving.value = false
  }
}
function clearPassword() {
  currentPassword.value = password.value = confirm.value = failure.value = ''
}
async function logout() {
  try {
    await send('auth/logout')
    emit('logout')
  } catch {
    error.value = '退出失败，请检查网络后重试。'
  }
}
const service = computed(() => available.find((item) => item.title === current.value))
const open = ref(false)
const data = ref<ScopedDirectory>()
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
  if (data.value?.scope !== 'full') return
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
    <nav v-for="group in groups" :key="group.label">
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
      <span>{{
        service ? '社区服务' : current === '账号与权限' ? '系统管理' : '基础管理'
      }}</span><ChevronRight :size="15" /><strong>{{ current }}</strong>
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
      <span class="avatar" :title="viewer.roleName">{{ viewer.displayName[0] }}</span>
      <strong class="role">{{ viewer.displayName }} · {{ viewer.roleName }}</strong>
      <button title="修改密码" aria-label="修改密码" @click="passwordForm?.showModal()">
        <KeyRound :size="17" />
      </button>
      <button title="退出登录" aria-label="退出登录" @click="logout"><LogOut :size="17" /></button>
    </header>
    <main>
      <div class="alert" role="alert" v-if="error">
        {{ error }} <button @click="refresh">重试</button>
      </div>
      <div v-if="loading && !data">正在加载社区数据…</div>
      <template v-if="data">
        <Residents
          v-if="current === '居民档案' && data.scope === 'full'"
          :directory="data"
          @saved="updateResident"
        />
        <Accounts
          v-else-if="current === '账号与权限' && data.scope === 'full'"
          :viewer="viewer"
          :directory="data"
        />
        <Medical
          v-else-if="current === medical.title"
          :viewer="viewer"
          :directory="data"
          @profile-saved="refresh"
        />
        <Canteen v-else-if="current === canteen.title" :viewer="viewer" />
        <Care v-else-if="current === care.title" :directory="data" />
        <CareSelf v-else-if="current === careSelf.title" />
        <CareNurse v-else-if="current === careNurse.title" :directory="data" />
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
            <p>当前为规划页面，业务功能尚未接入。</p>
          </section>
        </template>
        <template v-else-if="data.scope === 'full'">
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
  <dialog ref="passwordForm" @close="clearPassword">
    <form @submit.prevent="changePassword">
      <h2>修改密码</h2>
      <p>{{ viewer.username }} · {{ viewer.roleName }}</p>
      <label
        >原密码<input
          type="password"
          autocomplete="current-password"
          v-model="currentPassword"
          required
      /></label>
      <label
        >新密码<input
          type="password"
          autocomplete="new-password"
          v-model="password"
          required
          minlength="10"
          maxlength="128"
          placeholder="10 至 128 位"
      /></label>
      <label
        >确认密码<input type="password" autocomplete="new-password" v-model="confirm" required
      /></label>
      <p class="alert" role="alert" v-if="failure">{{ failure }}</p>
      <div class="actions">
        <button type="button" @click="passwordForm?.close()">取消</button
        ><button class="primary" :disabled="saving">保存密码</button>
      </div>
    </form>
  </dialog>
</template>
<style scoped>
.role {
  max-width: 25vw;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
@media (max-width: 420px) {
  header > span:first-of-type,
  header > svg {
    display: none;
  }
}
</style>
