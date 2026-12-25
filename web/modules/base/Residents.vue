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
import {
  sexNames,
  identityTypes,
  registrationTypes,
  relationships,
  houseLabel,
  type Directory,
  type Resident,
  type ResidentDetails,
} from '../../../shared/community.ts'
import { api } from '../../api.ts'
import { parseIdentity } from '../../../shared/identity.ts'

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
const houses = computed(() => new Map(props.directory.houses.map((h) => [h.id, h])))
const home = (id: number) => houses.value.get(id)
const filtered = computed(() =>
  rows.value.filter(
    (r) =>
      (filter.value === 'all' || r.status === filter.value) &&
      [
        r.name,
        r.address,
        code(r.id),
        r.mobile ?? '',
        r.identityTail ?? '',
        home(r.houseId)?.grid ?? '',
        home(r.houseId)?.estate ?? '',
      ].some((s) => s.replaceAll(' ', '').includes(query.value.toUpperCase().replaceAll(' ', ''))),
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
const editing = ref(false)
function details(row?: Resident): ResidentDetails {
  return {
    sex: row?.sex ?? '0',
    birthDate: row?.birthDate ?? null,
    mobile: row?.mobile ?? null,
    identityType: row?.identityType ?? null,
    identityTail: row?.identityTail ?? null,
    registrationType: row?.registrationType ?? null,
    contactName: row?.contactName ?? null,
    contactMobile: row?.contactMobile ?? null,
    movedIn: row?.movedIn ?? null,
    relationship: row?.relationship ?? null,
    headId: row?.headId ?? null,
  }
}
const draft = ref(details())
// 完整号码只在当前弹窗录入。清空号码后恢复原来手填的性别和生日。
const identityNumber = ref('')
const parsed = computed(() =>
  identityNumber.value.trim() ? parseIdentity(identityNumber.value) : null,
)
const identityError = computed(() => {
  const value = parsed.value
  if (!value) return ''
  if ('error' in value) return value.error
  const { sex, birthDate } = draft.value
  if ((sex === '1' || sex === '2') && sex !== value.sex) return '性别与身份证号不符，请核对后再保存'
  if (birthDate && birthDate !== value.birthDate) return '出生日期与身份证号不符，请核对后再保存'
  return ''
})
const derived = computed(() =>
  parsed.value && 'number' in parsed.value && !identityError.value ? parsed.value : null,
)
const locked = computed(() => !!selected.value?.hasIdentityNumber || !!derived.value)
const sex = computed({
  get: () => derived.value?.sex ?? draft.value.sex,
  set: (value: ResidentDetails['sex']) => (draft.value.sex = value),
})
const birthDate = computed({
  get: () => derived.value?.birthDate ?? draft.value.birthDate,
  set: (value: string | null) => (draft.value.birthDate = value),
})
function changeType() {
  identityNumber.value = ''
  draft.value.identityTail = null
}
function onIdentityInput() {
  draft.value.identityType ??= '居民身份证'
  error.value = ''
}
const heads = computed(() =>
  rows.value.filter(
    (r) =>
      r.houseId === houseId.value &&
      r.relationship === '户主' &&
      r.status === 'approved' &&
      r.id !== selected.value?.id,
  ),
)
const family = computed(() => {
  const r = selected.value
  if (!r?.relationship) return []
  const headId = r.headId ?? r.id
  return rows.value.filter((m) => m.id !== r.id && (m.headId === headId || m.id === headId))
})
const needsHead = computed(() => draft.value.relationship && draft.value.relationship !== '户主')
const busy = ref(false)
const error = ref('')
const notice = ref('')
let timer: ReturnType<typeof setTimeout>

// 编辑使用独立副本。只有服务端确认写入后才替换名录中的数据。
function show(row?: Resident) {
  identityNumber.value = ''
  selected.value = row
  editing.value = false
  name.value = row?.name ?? ''
  houseId.value = row?.houseId ?? 0
  draft.value = details(row)
  error.value = ''
  notice.value = ''
  dialog.value?.showModal()
}
async function save() {
  if (
    busy.value ||
    identityError.value ||
    (!editing.value && selected.value?.status === 'approved')
  )
    return
  busy.value = true
  error.value = ''
  try {
    const fields = {
      ...draft.value,
      headId: needsHead.value ? draft.value.headId : null,
      ...(derived.value
        ? {
            identityNumber: derived.value.number,
            identityTail: null,
            sex: derived.value.sex,
            birthDate: derived.value.birthDate,
          }
        : {}),
    }
    const result = selected.value
      ? editing.value
        ? await api.supplement(selected.value.id, fields)
        : await api.approve(selected.value.id)
      : await api.register({ name: name.value, houseId: houseId.value, ...fields })
    emit('saved', result)
    if (!selected.value) {
      query.value = ''
      filter.value = 'all'
      page.value = 1
    }
    dialog.value?.close()
    notice.value = editing.value
      ? '居民资料已更新'
      : selected.value
        ? '审核通过，居民档案已生效'
        : '登记成功，档案待审核'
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
          placeholder="姓名、编号、网格、住宅或尾号"
          aria-label="搜索姓名、编号、网格、住宅或尾号"
      /></label>
    </div>
    <div class="scroll">
      <table class="residents">
        <thead>
          <tr>
            <th>居民姓名</th>
            <th>居民编号</th>
            <th>关联住宅</th>
            <th>本人手机</th>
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
                }}</span>
                <div>
                  <b>{{ row.name }}</b><small>{{ sexNames[row.sex] }}</small>
                </div>
              </div>
            </td>
            <td>{{ code(row.id) }}</td>
            <td>
              {{ row.address }}<br /><span class="sub"
                >{{ home(row.houseId)?.grid }} {{ row.relationship }}</span
              >
            </td>
            <td>{{ row.mobile || '—' }}</td>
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
  <dialog
    ref="dialog"
    class="resident-dialog"
    aria-labelledby="dialog-title"
    @close="identityNumber = ''"
    @cancel="busy && $event.preventDefault()"
  >
    <form @submit.prevent="save">
      <div class="heading">
        <h2 id="dialog-title">
          {{
            editing
              ? '补录居民资料'
              : !selected
                ? '登记居民'
                : selected.status === 'pending'
                  ? '审核档案'
                  : '档案详情'
          }}
        </h2>
        <button type="button" aria-label="关闭" :disabled="busy" @click="dialog?.close()">
          <X :size="20" />
        </button>
      </div>
      <template v-if="!selected || editing">
        <p v-if="selected?.hasIdentityNumber">身份证已绑定，证件、性别和出生日期只读。</p>
        <p v-else-if="derived">
          <template v-if="draft.identityTail && draft.identityTail !== derived.number.slice(-4)">
            原尾号 {{ draft.identityTail }} 将更新为 {{ derived.number.slice(-4) }}。
          </template>
          请核对虚构号码。保存后仅显示末四位，不能自行换绑。
        </p>
        <p v-else>仅填虚构资料。身份证号可自动填写性别和出生日期，保存后仅显示末四位。</p>
        <section class="fields">
          <label
            >居民姓名<input
              v-model.trim="name"
              placeholder="请输入姓名"
              maxlength="32"
              :disabled="editing"
              required
              autofocus
          /></label>
          <label
            >关联住宅<select
              v-model="houseId"
              :disabled="editing"
              @change="draft.headId = null"
              required
            >
              <option :value="0" disabled>请选择住宅</option>
              <option v-for="h in directory.houses" :key="h.id" :value="h.id">
                {{ houseLabel(h) }}
              </option>
            </select></label
          >
          <label
            >性别<select v-model="sex" :disabled="locked">
              <option v-for="(label, k) in sexNames" :key="k" :value="k">{{ label }}</option>
            </select></label
          >
          <label
            >出生日期<input type="date" v-model="birthDate" :disabled="locked" min="1900-01-01"
          /></label>
          <label
            >证件类型<select
              v-model="draft.identityType"
              :disabled="selected?.hasIdentityNumber"
              @change="changeType"
            >
              <option :value="null">未登记</option>
              <option v-for="v in identityTypes" :key="v">{{ v }}</option>
            </select></label
          >
          <label v-if="selected?.hasIdentityNumber"
            >身份证号<input disabled :value="'**************' + selected.identityTail"
          /></label>
          <label v-else-if="!draft.identityType || draft.identityType === '居民身份证'"
            >身份证号
            <input
              v-model.trim="identityNumber"
              autocomplete="off"
              spellcheck="false"
              :required="draft.identityType === '居民身份证' && !draft.identityTail"
              :placeholder="
                draft.identityTail
                  ? '原尾号 ' + draft.identityTail + '，留空保留'
                  : '18 位号码，末位可为 X'
              "
              @input="onIdentityInput"
              :aria-invalid="!!identityError"
              :aria-describedby="identityError ? 'identity-error' : undefined"
            />
          </label>
          <label v-else
            >证件末四位<input
              maxlength="4"
              v-model.trim="draft.identityTail"
              placeholder="仅填写末四位"
          /></label>
          <span
            v-if="identityError"
            class="alert"
            id="identity-error"
            role="alert"
            style="grid-column: 1/-1"
            >{{ identityError }}</span
          >
          <label
            >常住类型<select v-model="draft.registrationType">
              <option :value="null">未登记</option>
              <option v-for="v in registrationTypes" :key="v">{{ v }}</option>
            </select></label
          >
          <label
            >入住日期<input type="date" v-model="draft.movedIn" :min="birthDate || '1900-01-01'"
          /></label>
          <label
            >与户主关系<select v-model="draft.relationship">
              <option :value="null">未绑定</option>
              <option v-for="v in relationships" :key="v">{{ v }}</option>
            </select></label
          >
          <label v-if="needsHead"
            >同住户主<select v-model="draft.headId" required>
              <option :value="null" disabled>
                {{ heads.length ? '请选择户主' : '该住宅暂无已入档户主' }}
              </option>
              <option v-for="h in heads" :key="h.id" :value="h.id">
                {{ h.name }} · {{ code(h.id) }}
              </option>
            </select></label
          >
          <label
            >本人手机<input
              type="tel"
              maxlength="11"
              v-model.trim="draft.mobile"
              placeholder="138****0001"
          /></label>
          <label>紧急联系人<input maxlength="32" v-model.trim="draft.contactName" /></label>
          <label
            >联系人手机<input
              type="tel"
              maxlength="11"
              v-model.trim="draft.contactMobile"
              placeholder="138****0002"
          /></label>
        </section>
      </template>
      <dl v-else>
        <dt>居民姓名</dt>
        <dd>{{ selected.name }}</dd>
        <dt>居民编号</dt>
        <dd>{{ code(selected.id) }}</dd>
        <dt>性别 / 出生</dt>
        <dd>{{ sexNames[selected.sex] }} · {{ selected.birthDate || '未登记' }}</dd>
        <dt>证件</dt>
        <dd>
          {{ selected.identityType || '未登记' }}
          <template v-if="selected.hasIdentityNumber"
            >**************{{ selected.identityTail }}</template
          >
          <template v-else-if="selected.identityTail"
            >尾号 {{ selected.identityTail
            }}{{ selected.identityType === '居民身份证' ? '（待补录）' : '' }}</template
          >
        </dd>
        <dt>本人手机</dt>
        <dd>{{ selected.mobile || '未登记' }}</dd>
        <dt>紧急联系人</dt>
        <dd>{{ selected.contactName || '未登记' }} {{ selected.contactMobile }}</dd>
        <dt>常住类型</dt>
        <dd>{{ selected.registrationType || '未登记' }}</dd>
        <dt>所属网格</dt>
        <dd>
          {{ home(selected.houseId)?.community }} {{ home(selected.houseId)?.grid || '未登记' }}
        </dd>
        <dt>关联住宅</dt>
        <dd>{{ home(selected.houseId)?.estate }} {{ selected.address }}</dd>
        <dt>入住日期</dt>
        <dd>{{ selected.movedIn || '未登记' }}</dd>
        <dt>与户主关系</dt>
        <dd>{{ selected.relationship || '未绑定' }}</dd>
        <dt v-if="family.length">同户成员</dt>
        <dd v-if="family.length">
          {{ family.map((r) => r.name + '（' + r.relationship + '）').join('、') }}
        </dd>
        <dt>登记日期</dt>
        <dd>{{ date(selected.createdAt) }}</dd>
        <dt>档案状态</dt>
        <dd>{{ filters[selected.status] }}</dd>
        <dt v-if="selected.approvedAt">审核日期</dt>
        <dd v-if="selected.approvedAt">{{ date(selected.approvedAt) }}</dd>
      </dl>
      <p class="alert" v-if="error" role="alert">{{ error }}</p>
      <div class="actions">
        <button type="button" :disabled="busy" @click="dialog?.close()">
          {{ !editing && selected?.status === 'approved' ? '关闭' : '取消' }}
        </button>
        <button v-if="selected && !editing" type="button" :disabled="busy" @click="editing = true">
          补录资料
        </button>
        <button
          v-if="editing || selected?.status !== 'approved'"
          class="primary"
          :disabled="
            busy ||
            !!identityError ||
            (!selected && (!name.trim() || !houseId)) ||
            ((!selected || editing) && !!needsHead && !draft.headId)
          "
        >
          {{ editing ? '保存资料' : selected ? '审核通过' : '提交登记' }}
        </button>
      </div>
    </form>
  </dialog>
  <div v-if="notice" role="status" class="notice">{{ notice }}</div>
</template>

<style scoped>
.resident-dialog {
  width: min(620px, 94vw);
}
.fields {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px 18px;
}
.fields label {
  margin: 0;
  min-width: 0;
}
.fields input,
.fields select {
  padding: 8px 10px;
  height: 39px;
}
.fields :disabled {
  color: var(--muted);
  background: #f4f7f9;
}
.sub {
  color: var(--muted);
  font-size: 12px;
}
.resident-dialog dl {
  row-gap: 11px;
}
.resident-dialog .actions {
  position: sticky;
  bottom: -16px;
  background: white;
  padding: 12px 0;
}
@media (max-width: 550px) {
  .fields {
    grid-template-columns: minmax(0, 1fr);
  }
  .resident-dialog {
    padding: 16px;
  }
}
</style>
