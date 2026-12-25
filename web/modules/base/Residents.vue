<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  UserRoundPlus,
  Search,
  UsersRound,
  UserRoundCheck,
  Clock3,
  ChevronLeft,
  ChevronRight,
  X,
} from '@lucide/vue'
import type { Directory, Resident } from '../../../shared/community.ts'
import { api } from '../../api.ts'

const props = defineProps<{ directory: Directory }>()
const emit = defineEmits<{ saved: [row: Resident] }>()
const filters = { all: '全部', pending: '待审核', approved: '已入档' }
const filter = ref<keyof typeof filters>('all')
const query = ref('')
const page = ref(1)
const size = 6
const rows = computed(() => props.directory.residents)
const pending = computed(() => rows.value.filter((r) => r.status === 'pending').length)
const code = (id: number) => 'R' + String(id).padStart(4, '0')
const filtered = computed(() =>
  rows.value.filter(
    (r) =>
      (filter.value === 'all' || r.status === filter.value) &&
      [r.name, r.address, code(r.id)].some((s) =>
        s.replaceAll(' ', '').includes(query.value.toUpperCase().replaceAll(' ', '')),
      ),
  ),
)
const pages = computed(() => Math.max(1, Math.ceil(filtered.value.length / size)))
// 修改筛选时回到首页。审核导致列表缩短时，页码也要限制在新的总页数之内。
watch([filter, query], () => (page.value = 1))
watch(pages, (n) => (page.value = Math.min(n, page.value)))
const dialog = ref<HTMLDialogElement>()
const selected = ref<Resident>()
const name = ref('')
const houseId = ref(0)
const busy = ref(false)
const error = ref('')
const notice = ref('')
let timer: ReturnType<typeof setTimeout>

// 同一个弹窗用于三种操作。无记录时登记，待审时允许通过，已入档时只读。
function show(row?: Resident) {
  selected.value = row
  name.value = ''
  houseId.value = 0
  error.value = ''
  notice.value = ''
  dialog.value?.showModal()
}
async function save() {
  if (busy.value || selected.value?.status === 'approved') return
  busy.value = true
  error.value = ''
  try {
    const result = selected.value
      ? await api.approve(selected.value.id)
      : await api.register({ name: name.value, houseId: houseId.value })
    emit('saved', result)
    if (!selected.value) {
      query.value = ''
      filter.value = 'all'
      page.value = 1
    }
    dialog.value?.close()
    notice.value = selected.value ? '审核通过，居民档案已生效' : '登记成功，档案待审核'
    clearTimeout(timer)
    timer = setTimeout(() => (notice.value = ''), 3000)
  } catch (e) {
    error.value = e instanceof Error ? e.message : '操作失败，请重试'
  } finally {
    busy.value = false
  }
}
const date = (s: string) => new Date(s).toLocaleDateString('sv-SE')
</script>

<template>
  <div class="heading">
    <h1>居民档案</h1>
    <button class="primary" @click="show()"><UserRoundPlus :size="18" />登记居民</button>
  </div>
  <section class="summary">
    <div
      v-for="item in [
        { label: '登记总人数', count: rows.length, icon: UsersRound },
        { label: '已入档', count: rows.length - pending, icon: UserRoundCheck },
        { label: '待审核', count: pending, icon: Clock3 },
      ]"
      :key="item.label"
    >
      <span class="bubble"><component :is="item.icon" :size="23" /></span>
      <div>
        {{ item.label }}<strong>{{ item.count }}<small>人</small></strong>
      </div>
    </div>
  </section>
  <section class="panel">
    <div class="toolbar">
      <div class="tabs">
        <button
          v-for="(title, key) in filters"
          :key="key"
          :class="{ chosen: filter === key }"
          @click="filter = key"
        >
          {{ title }}
        </button>
      </div>
      <label class="search"
        ><Search :size="17" /><input
          type="search"
          v-model="query"
          placeholder="搜索姓名、编号或住宅"
          aria-label="搜索姓名、编号或住宅"
      /></label>
    </div>
    <div class="scroll">
      <table class="residents">
        <thead>
          <tr>
            <th>居民姓名</th>
            <th>居民编号</th>
            <th>关联住宅</th>
            <th>登记日期</th>
            <th>档案状态</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in filtered.slice((page - 1) * size, page * size)" :key="row.id">
            <td>
              <div class="person">
                <span class="initial" :class="'tone' + (row.id % 4)">{{
                  Array.from(row.name)[0]
                }}</span><b>{{ row.name }}</b>
              </div>
            </td>
            <td>{{ code(row.id) }}</td>
            <td>{{ row.address }}</td>
            <td>{{ date(row.createdAt) }}</td>
            <td>
              <span class="tag" :class="row.status">{{ filters[row.status] }}</span>
            </td>
            <td>
              <button class="link" @click="show(row)">
                {{ row.status === 'pending' ? '审核' : '详情' }}
              </button>
            </td>
          </tr>
          <tr v-if="!filtered.length">
            <td class="empty" colspan="6">暂无符合条件的居民档案</td>
          </tr>
        </tbody>
      </table>
    </div>
    <footer>
      共 {{ filtered.length }} 条记录<span class="spacer"></span>
      <button aria-label="上一页" :disabled="page === 1" @click="page--">
        <ChevronLeft :size="16" />
      </button>
      {{ page }} / {{ pages }}
      <button aria-label="下一页" :disabled="page === pages" @click="page++">
        <ChevronRight :size="16" />
      </button>
    </footer>
  </section>
  <dialog ref="dialog" aria-labelledby="dialog-title" @cancel="busy && $event.preventDefault()">
    <form @submit.prevent="save">
      <div class="heading">
        <h2 id="dialog-title">
          {{ !selected ? '登记居民' : selected.status === 'pending' ? '审核档案' : '档案详情' }}
        </h2>
        <button type="button" aria-label="关闭" :disabled="busy" @click="dialog?.close()">
          <X :size="20" />
        </button>
      </div>
      <template v-if="!selected">
        <p>本地演示，请使用虚构信息。审核通过后档案生效。</p>
        <label
          >居民姓名<input
            v-model.trim="name"
            placeholder="请输入姓名"
            maxlength="32"
            required
            autofocus
        /></label>
        <label
          >关联住宅<select v-model="houseId" required>
            <option :value="0" disabled>请选择住宅</option>
            <option v-for="h in directory.houses" :key="h.id" :value="h.id">{{ h.address }}</option>
          </select></label
        >
      </template>
      <dl v-else>
        <dt>居民姓名</dt>
        <dd>{{ selected.name }}</dd>
        <dt>居民编号</dt>
        <dd>{{ code(selected.id) }}</dd>
        <dt>关联住宅</dt>
        <dd>{{ selected.address }}</dd>
        <dt>登记日期</dt>
        <dd>{{ date(selected.createdAt) }}</dd>
        <dt>档案状态</dt>
        <dd>{{ filters[selected.status] }}</dd>
      </dl>
      <p class="alert" v-if="error" role="alert">{{ error }}</p>
      <div class="actions">
        <button type="button" :disabled="busy" @click="dialog?.close()">
          {{ selected?.status === 'approved' ? '关闭' : '取消' }}
        </button>
        <button
          v-if="selected?.status !== 'approved'"
          class="primary"
          :disabled="busy || (!selected && (!name.trim() || !houseId))"
        >
          {{ selected ? '审核通过' : '提交登记' }}
        </button>
      </div>
    </form>
  </dialog>
  <div v-if="notice" role="status" class="notice">{{ notice }}</div>
</template>
