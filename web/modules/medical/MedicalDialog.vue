<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { X, Trash2, Plus } from '@lucide/vue'
import type { Viewer } from '../../../shared/access.ts'
import type { ServiceResident, Doctor } from '../../../shared/community.ts'
import {
  periods,
  screeningNames,
  ticket,
  type MedicalData,
  type Period,
  type Profile,
  type Consultation,
} from '../../../shared/medical.ts'
import { type Action, submit, remaining, status } from './model.ts'

const props = defineProps<{
  viewer: Viewer
  action: Action
  data: MedicalData
  doctors: Doctor[]
  residents: ServiceResident[]
  selected: number
}>()
const emit = defineEmits<{
  close: []
  saved: [message: string, residentId: number, bookingId?: number]
  edit: [residentId: number, resourceId: number]
}>()
const modal = ref<HTMLDialogElement>()
onMounted(() => modal.value?.showModal())
// 父组件用操作类型作为 key。切换操作时会重建弹窗，避免沿用上一次的表单值。
const action = props.action
const type = action.type
const row = 'row' in action ? action.row : undefined
const booking = type === '预约挂号' || type === '疫苗预约'
const vaccine = type === '疫苗预约'
const residentId = ref(row?.residentId ?? props.selected)
const resident = computed(() => props.residents.find((r) => r.id === residentId.value))
const profile = computed(() => props.data.profiles.find((p) => p.residentId === residentId.value))
// 在副本中编辑，取消时不会改动工作台已加载的档案。
const edit = ref<Profile>({
  residentId: residentId.value,
  birthDate: null,
  history: '',
  chronic: '',
  allergies: '',
  screening: 'unknown',
  ...profile.value,
})
const resourceId = ref('resourceId' in action ? action.resourceId : 0)
const department = ref(props.doctors.find((d) => d.id === resourceId.value)?.department)
const doctorOptions = computed(() => props.doctors.filter((d) => d.department === department.value))
// 切换科室后重选医生，防止提交上一科室的医生编号。
watch(department, () => {
  resourceId.value = doctorOptions.value[0]?.id ?? 0
})
const vaccineInfo = computed(() => props.data.vaccines.find((v) => v.id === resourceId.value))
const day = ref(props.data.today)
const period = ref<Period>('现场')
const options = computed(() => periods(day.value, props.data.today))
// 当天与未来日期的时段不同，切换日期时同时重置时段。
watch(day, () => (period.value = options.value[0]))
const slots = (p: Period) => remaining(props.data, vaccine, resourceId.value, day.value, p)

// 根据本地数据提前提示冲突。提交时服务端仍会重新核对年龄、禁忌、时段和库存。
const warning = computed(() => {
  if (!booking) return ''
  if (vaccine && (!profile.value?.birthDate || profile.value.screening !== 'clear'))
    return props.viewer.role === 'resident'
      ? '请联系社区医生补充出生日期并核对接种禁忌。'
      : '请先填写出生日期，并核对接种禁忌。'
  if (vaccine && !vaccineInfo.value?.stock) return '该疫苗库存不足。'
  if (slots(period.value) <= 0) return '该时段已约满，请选择其他时段。'
  if (
    props.data.bookings.some(
      (b) =>
        b.status !== 'cancelled' &&
        b.residentId === residentId.value &&
        b.day === day.value &&
        b.period === period.value,
    )
  )
    return '该居民在此时段已有预约。'
  return ''
})
const consultation = ref<Consultation>({
  complaint: '',
  presentIllness: '',
  diagnosis: '',
  plan: '',
  revisitDate: null,
  drugs: [],
})
const record = computed(() => props.data.visits.find((v) => v.bookingId === row?.id))
const doctor = props.doctors.find((d) => d.id === row?.doctorId)
const product = props.data.vaccines.find((v) => v.id === row?.vaccineId)
const canReview = props.viewer.permissions.includes('pharmacy')
const drug = (id: number) => props.data.drugs.find((d) => d.id === id)
const stock = ref({ quantity: 1, name: '', spec: '' })
const stockItem =
  'kind' in action
    ? (action.kind === 'drug' ? props.data.drugs : props.data.vaccines).find(
        (item) => item.id === action.id,
      )
    : undefined
const busy = ref(false)
const error = ref('')
// 空文案表示只读弹窗。病历仅在存在待复核处方时提供提交按钮。
const button = computed(() => {
  switch (type) {
    case '预约挂号':
    case '疫苗预约':
      return '确认预约'
    case '挂号凭证':
    case '接种凭证':
      return ''
    case '门诊病历':
      return canReview && record.value?.drugs.length && !record.value.pharmacist ? '确认复核' : ''
    case '接诊':
      return '完成问诊并归档'
    case '登记接种':
      return '确认已接种'
    case '编辑健康档案':
      return '保存档案'
    case '取消预约':
      return '确认取消'
    default:
      return '确认入库'
  }
})

// 新增处方行时优先选择有库存且本次尚未使用的药品，服务端还会检查手动改选后的重复项。
function addLine() {
  const next = props.data.drugs.find(
    (d) => d.stock && !consultation.value.drugs.some((line) => line.drugId === d.id),
  )
  if (next) consultation.value.drugs.push({ drugId: next.id, quantity: 1, instructions: '' })
  else error.value = '没有其他有库存的药品'
}

// 弹窗负责提交，父组件负责更新队列。失败时保留表单内容，方便修正后重试。
async function save() {
  if (!button.value || busy.value || warning.value) return
  busy.value = true
  error.value = ''
  try {
    const id = residentId.value
    const path = 'bookings/' + row?.id + '/'
    if (booking) {
      const result = await submit('bookings', {
        residentId: id,
        doctorId: vaccine ? null : resourceId.value,
        vaccineId: vaccine ? resourceId.value : null,
        day: day.value,
        period: period.value,
      })
      emit('saved', '预约成功，可在队列中查看凭证。', id, result.id)
    } else if (type === '编辑健康档案') {
      await submit(
        'profiles/' + id,
        { ...edit.value, birthDate: edit.value.birthDate || null },
        'PUT',
      )
      emit('saved', '已保存健康档案。', id)
    } else if (type === '接诊') {
      await submit(path + 'visit', {
        ...consultation.value,
        revisitDate: consultation.value.revisitDate || null,
      })
      emit('saved', '门诊病历已归档。', id, row!.id)
    } else if (type === '门诊病历') {
      await submit(path + 'review', {})
      emit('saved', '处方已复核。', id)
    } else if (type === '取消预约' || type === '登记接种') {
      await submit(path + (type === '取消预约' ? 'cancel' : 'vaccinate'), {})
      emit(
        'saved',
        type === '取消预约' ? '已取消预约，号源已释放。' : '已登记接种并写入健康档案。',
        id,
      )
    } else if ('kind' in action) {
      await submit('stock', { ...stock.value, kind: action.kind, id: action.id })
      emit('saved', '已更新库存。', id)
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : '操作失败，请重试'
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <dialog
    ref="modal"
    class="med-dialog"
    :class="{ wide: type === '接诊' || type === '门诊病历' }"
    aria-labelledby="medical-title"
    @cancel.prevent="!busy && emit('close')"
  >
    <form @submit.prevent="save">
      <div class="heading">
        <h2 id="medical-title">
          {{ viewer.role === 'pharmacy' && type === '门诊病历' ? '处方复核' : type }}
        </h2>
        <button type="button" aria-label="关闭" :disabled="busy" @click="emit('close')">
          <X :size="19" />
        </button>
      </div>
      <template v-if="booking">
        <label
          >居民<select v-model="residentId" required>
            <option v-for="r in residents" :key="r.id" :value="r.id">
              {{ r.name }} · R{{ String(r.id).padStart(4, '0') }}
            </option>
          </select></label
        >
        <template v-if="!vaccine">
          <div class="med-pair">
            <label
              >科室<select v-model="department">
                <option v-for="dep in new Set(doctors.map((d) => d.department))" :key="dep">
                  {{ dep }}
                </option>
              </select></label
            >
            <label
              >医生<select v-model="resourceId">
                <option v-for="d in doctorOptions" :key="d.id" :value="d.id">{{ d.name }}</option>
              </select></label
            >
          </div>
        </template>
        <template v-else>
          <label
            >疫苗种类<select v-model="resourceId">
              <option v-for="v in data.vaccines" :key="v.id" :value="v.id">
                {{ v.name }} · {{ v.minAge }}–{{ v.maxAge }} 岁 · 剩余 {{ v.stock }} 份
              </option>
            </select></label
          >
          <div class="med-note">
            出生日期 {{ profile?.birthDate || '未填写' }} ·
            {{ screeningNames[profile?.screening ?? 'unknown'] }}
            <button
              v-if="viewer.permissions.includes('clinical')"
              type="button"
              @click="emit('edit', residentId, resourceId)"
            >
              编辑健康档案
            </button>
          </div>
        </template>
        <label
          >预约日期<select v-model="day">
            <option v-for="d in data.days" :key="d" :value="d">
              {{ d }}{{ d === data.today ? '（今天）' : '' }}
            </option>
          </select></label
        >
        <div class="med-buttons">
          <button
            type="button"
            v-for="p in options"
            :key="p"
            class="secondary"
            :aria-pressed="period === p"
            @click="period = p"
          >
            {{ p }} · 余 {{ Math.max(0, slots(p)) }} 号
          </button>
        </div>
        <p v-if="warning" role="alert" class="alert">{{ warning }}</p>
      </template>
      <template v-else-if="type === '编辑健康档案'">
        <b>{{ resident?.name }} · R{{ residentId }}</b>
        <label
          >出生日期<input
            v-model="edit.birthDate"
            type="date"
            min="1900-01-01"
            :max="data.today"
            :disabled="resident?.hasIdentityNumber"
        /></label>
        <small v-if="resident?.hasIdentityNumber">出生日期来自已绑定的身份证，不能单独修改。</small>
        <label>既往史<textarea v-model="edit.history" maxlength="500" rows="2"></textarea></label>
        <label>过敏史<input v-model="edit.allergies" maxlength="500" /></label>
        <label>慢病标签<input v-model="edit.chronic" maxlength="500" /></label>
        <label
          >接种禁忌核验<select v-model="edit.screening">
            <option v-for="(text, key) in screeningNames" :key="key" :value="key">
              {{ text }}
            </option>
          </select></label
        >
        <p>出生日期与居民档案共用。核验结果由演示人员录入，请勿填写真实资料。</p>
      </template>
      <template v-else-if="row">
        <div class="med-ticket">
          <strong>{{ ticket(row) }}</strong><span>{{ status(row, data.today) }}</span>
          <div>
            {{ resident?.name }} ·
            {{ doctor ? doctor.department + ' / ' + doctor.name : product?.name }}
          </div>
          <div>{{ row.day }} · {{ row.period }} · 青禾社区卫生站</div>
        </div>
        <template v-if="type === '接诊' || type === '登记接种'">
          <dl class="med-info">
            <dt>过敏史</dt>
            <dd>{{ profile?.allergies || '未填写' }}</dd>
            <dt>既往史</dt>
            <dd>{{ profile?.history || '未填写' }}</dd>
            <dt>慢病标签</dt>
            <dd>{{ profile?.chronic || '未填写' }}</dd>
            <template v-if="type === '登记接种'"
              ><dt>禁忌核验</dt>
              <dd>{{ screeningNames[profile?.screening ?? 'unknown'] }}</dd></template
            >
          </dl>
        </template>
        <template v-if="type === '接诊'">
          <div class="med-pair">
            <label
              >主诉<textarea required maxlength="500" v-model="consultation.complaint"></textarea>
            </label>
            <label
              >现病史<textarea
                required
                maxlength="500"
                v-model="consultation.presentIllness"
              ></textarea>
            </label>
            <label
              >诊断<textarea required maxlength="500" v-model="consultation.diagnosis"></textarea>
            </label>
            <label
              >处理意见<textarea required maxlength="500" v-model="consultation.plan"></textarea>
            </label>
          </div>
          <label
            >复诊日期（可选）<input
              type="date"
              v-model="consultation.revisitDate"
              :min="data.days[1]"
          /></label>
          <div class="med-line">
            <b>处方（可选）</b
            ><button
              type="button"
              class="secondary"
              :disabled="consultation.drugs.length >= 10"
              @click="addLine"
            >
              <Plus :size="15" />添加药品
            </button>
          </div>
          <div class="med-rx" v-for="(line, i) in consultation.drugs" :key="i">
            <label
              >药品与规格<select v-model="line.drugId">
                <option v-for="d in data.drugs" :key="d.id" :value="d.id" :disabled="!d.stock">
                  {{ d.name }} · {{ d.spec }} · 余 {{ d.stock }}
                </option>
              </select></label
            >
            <label
              >数量<input
                required
                v-model.number="line.quantity"
                type="number"
                min="1"
                :max="drug(line.drugId)?.stock"
            /></label>
            <label>用法用量<input required v-model="line.instructions" maxlength="120" /></label>
            <button type="button" aria-label="移除药品" @click="consultation.drugs.splice(i, 1)">
              <Trash2 :size="17" />
            </button>
          </div>
          <p>归档时扣减库存，处方进入药师复核队列。</p>
        </template>
        <template v-else-if="record">
          <dl class="med-info" v-if="viewer.role !== 'pharmacy'">
            <dt>主诉</dt>
            <dd>{{ record.complaint }}</dd>
            <dt>现病史</dt>
            <dd>{{ record.presentIllness }}</dd>
            <dt>诊断</dt>
            <dd>{{ record.diagnosis }}</dd>
            <dt>处理意见</dt>
            <dd>{{ record.plan }}</dd>
            <dt>复诊提醒</dt>
            <dd>{{ record.revisitDate || '未安排' }}</dd>
          </dl>
          <template v-if="record.drugs.length">
            <h3>门诊处方 · {{ doctor?.name }} 医生</h3>
            <p v-for="line in record.drugs" :key="line.drugId">
              {{ drug(line.drugId)?.name }} · {{ drug(line.drugId)?.spec }} ×
              {{ line.quantity }}　{{ line.instructions }}
            </p>
            <p v-if="record.pharmacist">复核药师　{{ record.pharmacist }}</p>
            <p v-else-if="canReview">复核后将以当前账号签名 · {{ viewer.displayName }}</p>
            <p v-else>处方待复核</p>
          </template>
          <p v-else>本次未开具处方。</p>
        </template>
        <p v-else-if="type === '取消预约'">
          确认取消这条预约？{{ row.vaccineId ? '已预留的疫苗将退回库存。' : '' }}
        </p>
        <p v-else-if="row.status === 'booked' && row.day >= data.today">
          请在预约时段到站，向工作人员出示此凭证。
        </p>
        <p v-else-if="row.finishedAt">处理时间 {{ row.finishedAt }} UTC</p>
      </template>
      <template v-else>
        <template v-if="type === '登记药品'">
          <label>药品名称<input required maxlength="50" v-model="stock.name" /></label>
          <label>规格<input required maxlength="50" v-model="stock.spec" /></label>
        </template>
        <p v-else>{{ stockItem?.name }} · 当前库存 {{ stockItem?.stock }}</p>
        <label
          >入库数量<input
            type="number"
            min="1"
            max="10000"
            required
            v-model.number="stock.quantity"
        /></label>
      </template>
      <p class="alert" role="alert" v-if="error">{{ error }}</p>
      <div class="actions">
        <button type="button" :disabled="busy" @click="emit('close')">
          {{ button ? '返回' : '关闭窗口' }}
        </button>
        <button class="primary" type="submit" v-if="button" :disabled="busy || !!warning">
          {{ button }}
        </button>
      </div>
    </form>
  </dialog>
</template>
