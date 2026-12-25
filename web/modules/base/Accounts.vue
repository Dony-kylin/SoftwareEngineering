<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue'
import { UserRoundPlus, Search, X } from '@lucide/vue'
import type { AccessList, Account, Role, Viewer } from '../../../shared/access.ts'
import type { Directory } from '../../../shared/community.ts'
import { request, send } from '../../api.ts'
const props = defineProps<{ viewer: Viewer; directory: Directory }>()
const data = ref<AccessList>({ users: [], roles: [] })
const dialog = ref<HTMLDialogElement>()
const edited = ref<Account>()
const login = ref(''),
  name = ref(''),
  password = ref(''),
  role = ref<Role>('community')
const active = ref(true),
  residentId = ref<number | null>(null),
  doctorId = ref<number | null>(null)
const search = ref(''),
  tab = ref('全部账号'),
  error = ref(''),
  problem = ref(''),
  busy = ref(false),
  message = ref('')
const state = { pending: '待审核', active: '已启用', disabled: '已停用' }
const rows = computed(() =>
  data.value.users.filter(
    (r) =>
      (tab.value !== '待审核' || r.status === 'pending') &&
      [r.username, r.displayName, r.roleName].some((s) =>
        s.toLowerCase().includes(search.value.trim().toLowerCase()),
      ),
  ),
)
const selected = computed(() => data.value.roles.find((r) => r.code === role.value))
const taken = (key: 'residentId' | 'doctorId', id: number) =>
  data.value.users.some((u) => u.id !== edited.value?.id && u[key] === id)
const residents = computed(() =>
  props.directory.residents.filter((r) => r.status === 'approved' && !taken('residentId', r.id)),
)
const doctors = computed(() => props.directory.doctors.filter((r) => !taken('doctorId', r.id)))
async function load() {
  error.value = ''
  try {
    data.value = await request<AccessList>('users')
  } catch (e) {
    error.value = (e as Error).message
  }
}
onMounted(load)
watch(tab, () => {
  search.value = ''
})
watch(() => props.directory, load)
function show(row?: Account) {
  edited.value = row
  name.value = row?.displayName ?? ''
  login.value = row?.username ?? ''
  role.value = row?.role ?? 'community'
  residentId.value = row?.residentId ?? null
  doctorId.value = row?.doctorId ?? null
  active.value = row?.status !== 'disabled'
  password.value = problem.value = message.value = ''
  dialog.value?.showModal()
}
async function save() {
  busy.value = true
  problem.value = ''
  const row = edited.value
  try {
    await send(
      row ? 'users/' + row.id : 'users',
      {
        username: login.value,
        displayName: name.value,
        role: role.value,
        password: password.value || undefined,
        status: active.value ? 'active' : 'disabled',
        residentId: role.value === 'resident' ? residentId.value : null,
        doctorId: role.value === 'doctor' ? doctorId.value : null,
      },
      row ? 'PATCH' : 'POST',
    )
    dialog.value?.close()
    message.value = '账号 ' + login.value + (row ? ' 已更新' : ' 已创建')
    await load()
  } catch (e) {
    problem.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <div class="heading">
    <h1>账号与权限</h1>
    <button class="primary" @click="show()"><UserRoundPlus :size="17" />新建账号</button>
  </div>
  <p class="alert" role="alert" v-if="error">{{ error }} <button @click="load">重试</button></p>
  <p role="status" v-if="message">{{ message }}</p>
  <section class="panel">
    <div class="toolbar">
      <div class="tabs">
        <button
          v-for="t in ['全部账号', '待审核', '角色权限']"
          :key="t"
          :class="{ chosen: t === tab }"
          @click="tab = t"
        >
          {{ t
          }}<span v-if="t === '待审核'">{{
            data.users.filter((r) => r.status === 'pending').length
          }}</span>
        </button>
      </div>
      <label v-if="tab !== '角色权限'" class="search"
        ><Search :size="17" /><input
          type="search"
          v-model="search"
          aria-label="搜索账号"
          placeholder="账号、姓名或角色"
      /></label>
    </div>
    <div class="scroll">
      <table v-if="tab === '角色权限'">
        <thead>
          <tr>
            <th>角色</th>
            <th>可用权限</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="r in data.roles" :key="r.code">
            <td>{{ r.name }}</td>
            <td class="rights">{{ r.permissions.join(' · ') }}</td>
          </tr>
        </tbody>
      </table>
      <table v-else>
        <thead>
          <tr>
            <th>姓名</th>
            <th>账号</th>
            <th>角色</th>
            <th>关联档案</th>
            <th>状态</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="r in rows" :key="r.id">
            <td>{{ r.displayName }}</td>
            <td>{{ r.username }}</td>
            <td>{{ r.roleName }}</td>
            <td>
              {{
                r.residentId ? '居民 R' + r.residentId : r.doctorId ? '医生 D' + r.doctorId : '—'
              }}
            </td>
            <td>
              <span
                class="tag"
                :class="{ pending: r.status === 'pending', inactive: r.status === 'disabled' }"
                >{{ state[r.status] }}</span
              >
            </td>
            <td>
              <span v-if="r.id === viewer.id">当前账号</span
              ><button v-else class="link" @click="show(r)">
                {{ r.status === 'pending' ? '审核申请' : '管理' }}
              </button>
            </td>
          </tr>
          <tr v-if="!rows.length">
            <td colspan="6" class="empty">暂无匹配的账号</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
  <dialog ref="dialog" @cancel="busy && $event.preventDefault()" @close="password = ''">
    <form @submit.prevent="save">
      <div class="heading">
        <h2>
          {{ !edited ? '新建账号' : edited.status === 'pending' ? '审核居民申请' : '管理账号' }}
        </h2>
        <button type="button" aria-label="关闭" :disabled="busy" @click="dialog?.close()">
          <X :size="19" />
        </button>
      </div>
      <label
        >账号<input
          v-model.trim="login"
          :disabled="!!edited"
          autocomplete="off"
          required
          minlength="3"
          maxlength="32"
      /></label>
      <label>姓名<input v-model.trim="name" required maxlength="32" /></label>
      <label
        >角色<select v-model="role" :disabled="edited?.status === 'pending'">
          <option v-for="r in data.roles" :key="r.code" :value="r.code">{{ r.name }}</option>
        </select></label
      >
      <p>权限范围 · {{ selected?.permissions.join('、') }}</p>
      <label v-if="edited"
        >账号状态<select v-model="active">
          <option :value="true">启用</option>
          <option :value="false">停用</option>
        </select></label
      >
      <template v-if="role === 'resident' && (active || edited?.residentId)">
        <label
          >绑定居民<select v-model="residentId" required>
            <option :value="null" disabled>选择已入档且未绑定的居民</option>
            <option v-for="r in residents" :key="r.id" :value="r.id">
              {{ r.name }} · R{{ r.id }} · {{ r.address }}
            </option>
          </select></label
        >
        <p>请先核实申请人身份。未入档居民需先在「居民档案」完成登记和审核。</p>
      </template>
      <label v-if="role === 'doctor'"
        >绑定医生<select v-model="doctorId" required>
          <option :value="null" disabled>选择未绑定的医生</option>
          <option v-for="d in doctors" :value="d.id" :key="d.id">
            {{ d.name }} · {{ d.department }}
          </option>
        </select></label
      >
      <label v-if="edited?.status !== 'pending'"
        >{{ edited ? '重置密码' : '初始密码'
        }}<input
          v-model="password"
          type="password"
          minlength="10"
          maxlength="128"
          :required="!edited"
          autocomplete="new-password"
          :placeholder="edited ? '留空则不修改' : '10 至 128 位'"
      /></label>
      <p v-if="edited">保存后，该账号需重新登录。</p>
      <p v-if="problem" class="alert" role="alert">{{ problem }}</p>
      <div class="actions">
        <button type="button" :disabled="busy" @click="dialog?.close()">取消</button
        ><button class="primary" :disabled="busy">
          {{
            !edited ? '创建账号' : edited.status === 'pending' && active ? '审核通过' : '保存修改'
          }}
        </button>
      </div>
    </form>
  </dialog>
</template>
<style scoped>
.link {
  margin: 0;
}
.inactive {
  background: #eee;
  color: #667987;
}
.rights {
  white-space: normal;
  min-width: 230px;
}
p[role='status'] {
  color: var(--green);
}
@media (max-width: 760px) {
  .toolbar {
    flex-wrap: wrap;
    padding: 0 14px 14px;
    gap: 10px;
  }
  .tabs {
    gap: 14px;
  }
}
</style>
