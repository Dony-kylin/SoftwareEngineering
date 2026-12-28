<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { X } from '@lucide/vue'
import type { ServiceResident } from '../../../shared/community.ts'
import {
  ageAt,
  applicationCode,
  applicationStatusNames,
  bedLabel,
  bedStatusNames,
  bedTypes,
  beijingDate,
  beijingDateTime,
  careLevels,
  paymentMethods,
  roomTypes,
  type BedType,
  type CareData,
  type CareLevel,
  type PaymentMethod,
  type RoomType,
} from '../../../shared/care.ts'
import { submit, type Action } from './model.ts'

const props = defineProps<{
  action: Action
  data: CareData
  residents: ServiceResident[]
}>()
const emit = defineEmits<{ close: []; saved: [message: string] }>()
const modal = ref<HTMLDialogElement>()
onMounted(() => modal.value?.showModal())

const action = props.action
const type = action.type
const row = 'row' in action ? action.row : undefined
const application = row && 'createdAt' in row ? row : undefined
const bedRow = row && 'floor' in row ? row : undefined
const resident = computed(() => props.residents.find((r) => r.id === application?.residentId))
const profile = computed(() =>
  props.data.profiles.find((p) => p.residentId === application?.residentId),
)
const bedName = (id: number | null) => {
  const bed = props.data.beds.find((item) => item.id === id)
  return bed ? bedLabel(bed) : '未分配'
}

const busy = ref(false)
const error = ref('')
const title = computed(() => (type === '查看申请' ? '床位申请详情' : type))
const button = computed(() => {
  switch (type) {
    case '查看申请':
      return ''
    case '登记申请':
      return '提交申请'
    case '评估':
      return '保存评估'
    case '办理入住':
      return '确认办理入住'
    case '照护记录':
      return '保存照护记录'
    case '转床':
      return '确认转床'
    case '退住':
      return '确认退住'
    case '退回评估':
      return '退回待评估'
    case '新增床位':
      return '保存床位'
    default:
      return bedRow?.status === 'free' ? '登记维修' : '恢复空闲'
  }
})

// 登记申请：已有未办结申请的居民不能重复提交。
const available = computed(() => {
  const active = new Set(
    props.data.applications
      .filter((row) => ['pending', 'approved', 'admitted'].includes(row.status))
      .map((row) => row.residentId),
  )
  return props.residents.filter((r) => !active.has(r.id))
})
const newResident = ref(available.value[0]?.id ?? 0)
const newLevel = ref<CareLevel>('一级')
const newExpected = ref(props.data.today)
const newNeed = ref('')

// 评估：护理等级决定可选的空闲床位，切换等级时清空不匹配的选择。
const passed = ref(true)
const assessLevel = ref<CareLevel>(application?.careLevel ?? '一级')
const assessment = ref('')
const assessBed = ref<number | null>(application?.bedId ?? null)
const assessBeds = computed(() =>
  props.data.beds.filter(
    (bed) =>
      bed.careLevel === assessLevel.value &&
      (bed.status === 'free' || (bed.status === 'reserved' && bed.id === application?.bedId)),
  ),
)
watch(assessLevel, () => {
  if (assessBeds.value.every((bed) => bed.id !== assessBed.value)) assessBed.value = null
})

// 办理入住：优先使用评估时预留的床位，其余按护理等级筛选空闲床位。
const admitBeds = computed(() =>
  props.data.beds.filter(
    (bed) =>
      bed.careLevel === application?.careLevel &&
      (bed.status === 'free' || (bed.status === 'reserved' && bed.id === application?.bedId)),
  ),
)
const admitBed = ref(application?.bedId ?? admitBeds.value[0]?.id ?? 0)
const admittedOn = ref(props.data.today)
const payment = ref<PaymentMethod>('月付')

// 照护记录、转床与退住都围绕同一张已入住申请。
const recordText = ref('')
const records = computed(() =>
  props.data.records.filter((item) => item.applicationId === application?.id),
)
const transferNote = ref('')
const transferBeds = computed(() =>
  props.data.beds.filter(
    (bed) => bed.status === 'free' && bed.careLevel === application?.careLevel,
  ),
)
const transferBed = ref(transferBeds.value[0]?.id ?? 0)
const blocked = computed(() => {
  if (type === '登记申请') return !available.value.length
  if (type === '办理入住') return !admitBeds.value.length
  if (type === '转床') return !transferBeds.value.length || transferBed.value === 0
  return false
})
const dischargedOn = ref(props.data.today)
const dischargeNote = ref('')
// 转床后申请单保留首次入住日，床位记录转入日，退住下限取两者较晚者。
const dischargeMin = computed(() => {
  const bed = props.data.beds.find((item) => item.id === application?.bedId)
  const dates = [application?.admittedOn, bed?.admittedOn].filter((value): value is string =>
    Boolean(value),
  )
  return dates.sort()[dates.length - 1] ?? props.data.today
})

// 新增床位：床位编号仍由数据库主键生成，这里只录入位置和属性。
const bedForm = ref<{
  center: string
  floor: number
  room: string
  bedNo: string
  bedType: BedType
  roomType: RoomType
  careLevel: CareLevel
  feeMonth: number
}>({
  center: '青禾颐养中心',
  floor: 5,
  room: '',
  bedNo: '01',
  bedType: '自理',
  roomType: '双人间',
  careLevel: '一级',
  feeMonth: 2400,
})

async function save() {
  if (!button.value || busy.value) return
  busy.value = true
  error.value = ''
  try {
    if (type === '登记申请') {
      await submit('applications', {
        residentId: newResident.value,
        careLevel: newLevel.value,
        careNeed: newNeed.value,
        expectedOn: newExpected.value,
      })
      emit('saved', '床位申请已登记，等待评估。')
    } else if (type === '评估' && application) {
      await submit('applications/' + application.id + '/assess', {
        approved: passed.value,
        careLevel: assessLevel.value,
        assessment: assessment.value,
        bedId: passed.value ? assessBed.value : null,
      })
      emit(
        'saved',
        passed.value ? '评估通过，申请进入待分配或待入住环节。' : '评估未通过，申请已归档。',
      )
    } else if (type === '办理入住' && application) {
      await submit('applications/' + application.id + '/admit', {
        bedId: admitBed.value,
        admittedOn: admittedOn.value,
        payment: payment.value,
      })
      emit('saved', '入住已办理，床位状态更新为占用。')
    } else if (type === '照护记录' && application) {
      await submit('applications/' + application.id + '/records', { content: recordText.value })
      emit('saved', '照护记录已保存。')
    } else if (type === '转床' && application) {
      await submit('applications/' + application.id + '/transfer', {
        bedId: transferBed.value,
        note: transferNote.value,
      })
      emit('saved', '转床已完成，原床位已释放。')
    } else if (type === '退住' && application) {
      await submit('applications/' + application.id + '/discharge', {
        dischargedOn: dischargedOn.value,
        note: dischargeNote.value,
      })
      emit('saved', '退住已办理，床位已恢复空闲。')
    } else if (type === '退回评估' && application) {
      await submit('applications/' + application.id + '/withdraw')
      emit('saved', '申请已退回待评估，预留床位已释放。')
    } else if (type === '新增床位') {
      await submit('beds', bedForm.value)
      emit('saved', '床位已登记。')
    } else if (bedRow) {
      await submit('beds/' + bedRow.id + '/status', {
        status: bedRow.status === 'free' ? 'maintenance' : 'free',
      })
      emit('saved', bedRow.status === 'free' ? '床位已登记维修。' : '床位已恢复空闲。')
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
    class="care-dialog"
    :class="{ wide: type === '评估' || type === '查看申请' || type === '照护记录' }"
    aria-labelledby="care-title"
    @cancel.prevent="!busy && emit('close')"
  >
    <form @submit.prevent="save">
      <div class="heading">
        <h2 id="care-title">{{ title }}</h2>
        <button type="button" aria-label="关闭" :disabled="busy" @click="emit('close')">
          <X :size="19" />
        </button>
      </div>

      <template v-if="type === '登记申请'">
        <p>由居民或家属在窗口提交，管理员核对居民档案后录入。</p>
        <label>
          居民
          <select v-model="newResident" required>
            <option v-for="r in available" :key="r.id" :value="r.id">
              {{ r.name }} · R{{ String(r.id).padStart(4, '0') }} ·
              {{ ageAt(r.birthDate, data.today) ?? '年龄未登记' }}
            </option>
          </select>
        </label>
        <label>
          护理等级
          <select v-model="newLevel">
            <option v-for="level in careLevels" :key="level" :value="level">{{ level }}</option>
          </select>
        </label>
        <label>
          期望入住日期
          <input v-model="newExpected" type="date" :min="data.today" required />
        </label>
        <label>
          照护需求
          <textarea
            v-model="newNeed"
            rows="3"
            maxlength="200"
            required
            placeholder="例如：术后短期照护，需要协助洗浴"
          ></textarea>
        </label>
        <p v-if="!available.length" class="alert">
          所有已入档居民都有未办结的申请，请先完成现有申请。
        </p>
      </template>

      <template v-else-if="type === '评估' && application">
        <dl class="care-info">
          <dt>申请人</dt>
          <dd>{{ resident?.name }} · R{{ String(application.residentId).padStart(4, '0') }}</dd>
          <dt>年龄</dt>
          <dd>{{ ageAt(resident?.birthDate, data.today) ?? '—' }}</dd>
          <dt>申请等级</dt>
          <dd>{{ application.careLevel }}</dd>
          <dt>期望入住</dt>
          <dd>{{ application.expectedOn }}</dd>
          <dt>照护需求</dt>
          <dd>{{ application.careNeed }}</dd>
          <dt>过敏史</dt>
          <dd>{{ profile?.allergies || '未填写' }}</dd>
          <dt>慢病标签</dt>
          <dd>{{ profile?.chronic || '未填写' }}</dd>
          <dt>既往史</dt>
          <dd>{{ profile?.history || '未填写' }}</dd>
        </dl>
        <label>
          评估结论
          <select v-model="passed">
            <option :value="true">通过，安排床位</option>
            <option :value="false">未通过，归档申请</option>
          </select>
        </label>
        <label>
          护理等级
          <select v-model="assessLevel">
            <option v-for="level in careLevels" :key="level" :value="level">{{ level }}</option>
          </select>
        </label>
        <label v-if="passed">
          预留床位（可选）
          <select v-model="assessBed">
            <option :value="null">暂不分配，入住时再选</option>
            <option v-for="bed in assessBeds" :key="bed.id" :value="bed.id">
              {{ bedLabel(bed) }} · {{ bed.bedType }} · {{ bed.feeMonth }} 元/月
            </option>
          </select>
        </label>
        <label>
          评估结论说明
          <textarea
            v-model="assessment"
            rows="3"
            maxlength="500"
            required
            placeholder="例如：ADL 评分 62 分，建议二级照护，家属已确认"
          ></textarea>
        </label>
      </template>

      <template v-else-if="type === '办理入住' && application">
        <dl class="care-info">
          <dt>申请编号</dt>
          <dd>{{ applicationCode(application) }}</dd>
          <dt>申请人</dt>
          <dd>{{ resident?.name }} · R{{ String(application.residentId).padStart(4, '0') }}</dd>
          <dt>评估等级</dt>
          <dd>{{ application.careLevel }}</dd>
          <dt>评估结论</dt>
          <dd>{{ application.assessment }}</dd>
        </dl>
        <label>
          分配床位
          <select v-model="admitBed" required>
            <option :value="0" disabled>请选择空闲床位</option>
            <option v-for="bed in admitBeds" :key="bed.id" :value="bed.id">
              {{ bedLabel(bed) }} · {{ bed.bedType }} · {{ bed.feeMonth }} 元/月
            </option>
          </select>
        </label>
        <label>
          入住日期
          <input
            v-model="admittedOn"
            type="date"
            :min="beijingDate(application.createdAt)"
            :max="data.today"
            required
          />
        </label>
        <label>
          缴费方式
          <select v-model="payment">
            <option v-for="item in paymentMethods" :key="item" :value="item">{{ item }}</option>
          </select>
        </label>
        <p v-if="!admitBeds.length" class="alert">
          当前没有与 {{ application.careLevel }} 匹配的空闲床位。
        </p>
      </template>

      <template v-else-if="type === '照护记录' && application">
        <p>
          {{ resident?.name }} · {{ applicationCode(application) }} · {{ application.careLevel }}
        </p>
        <div class="care-timeline" v-if="records.length">
          <div v-for="item in records" :key="item.id">
            <span>{{ beijingDateTime(item.recordedAt) }}</span>
            <b>{{ item.recordedBy }}</b>
            <p>{{ item.content }}</p>
          </div>
        </div>
        <p v-else>还没有照护记录。</p>
        <label>
          新增记录
          <textarea
            v-model="recordText"
            rows="3"
            maxlength="500"
            required
            placeholder="例如：上午协助洗浴，午餐进食正常，血压 128/76 mmHg"
          ></textarea>
        </label>
      </template>

      <template v-else-if="type === '转床' && application">
        <p>当前床位：{{ bedName(application.bedId) }}</p>
        <label>
          目标床位
          <select v-model="transferBed" required>
            <option :value="0" disabled>请选择同等级空闲床位</option>
            <option v-for="bed in transferBeds" :key="bed.id" :value="bed.id">
              {{ bedLabel(bed) }} · {{ bed.bedType }}
            </option>
          </select>
        </label>
        <label>
          转床说明（可选）
          <input v-model="transferNote" maxlength="300" placeholder="例如：家属要求靠近护理站" />
        </label>
        <p v-if="!transferBeds.length" class="alert">
          没有其他 {{ application.careLevel }} 空闲床位。
        </p>
      </template>

      <template v-else-if="type === '退住' && application">
        <p>
          {{ resident?.name }} · {{ applicationCode(application) }} · 入住日期
          {{ application.admittedOn }}
        </p>
        <label>
          退住日期
          <input
            v-model="dischargedOn"
            type="date"
            :min="dischargeMin"
            :max="data.today"
            required
          />
        </label>
        <label>
          退住说明（最多 497 字，可选）
          <textarea
            v-model="dischargeNote"
            rows="3"
            maxlength="497"
            placeholder="例如：家属接回家中照护，床位已清理"
          ></textarea>
        </label>
        <p>确认后床位恢复空闲，申请单归档为已退住。</p>
      </template>

      <template v-else-if="type === '退回评估' && application">
        <p>
          将 {{ resident?.name }} 的申请从“评估通过”退回“待评估”，
          {{ application.bedId ? '并释放已预留床位。' : '不涉及床位释放。' }}
        </p>
        <p>原评估结论和评估人记录会被清空，需重新评估。</p>
      </template>

      <template v-else-if="type === '新增床位'">
        <label>颐养中心<input v-model.trim="bedForm.center" maxlength="50" required /></label>
        <div class="care-pair">
          <label
            >楼层<input v-model.number="bedForm.floor" type="number" min="1" max="99" required
          /></label>
          <label
            >房间号<input v-model.trim="bedForm.room" maxlength="20" required placeholder="如 501"
          /></label>
          <label
            >床号<input v-model.trim="bedForm.bedNo" maxlength="10" required placeholder="如 01"
          /></label>
        </div>
        <div class="care-pair">
          <label>
            床位类型
            <select v-model="bedForm.bedType">
              <option v-for="item in bedTypes" :key="item" :value="item">{{ item }}</option>
            </select>
          </label>
          <label>
            房间类型
            <select v-model="bedForm.roomType">
              <option v-for="item in roomTypes" :key="item" :value="item">{{ item }}</option>
            </select>
          </label>
        </div>
        <div class="care-pair">
          <label>
            护理等级
            <select v-model="bedForm.careLevel">
              <option v-for="item in careLevels" :key="item" :value="item">{{ item }}</option>
            </select>
          </label>
          <label
            >月收费（元）<input
              v-model.number="bedForm.feeMonth"
              type="number"
              min="1"
              max="100000"
              required
          /></label>
        </div>
      </template>

      <template v-else-if="type === '床位状态' && bedRow">
        <p>{{ bedLabel(bedRow) }} · {{ bedRow.bedType }} · {{ bedRow.careLevel }}</p>
        <p v-if="bedRow.status === 'free'">登记维修后，该床位不再出现在可分配列表中。</p>
        <p v-else>恢复空闲后，该床位可重新参与评估与入住分配。</p>
      </template>

      <template v-else-if="type === '查看申请' && application">
        <dl class="care-info">
          <dt>申请编号</dt>
          <dd>{{ applicationCode(application) }}</dd>
          <dt>申请人</dt>
          <dd>{{ resident?.name }} · R{{ String(application.residentId).padStart(4, '0') }}</dd>
          <dt>年龄 / 等级</dt>
          <dd>
            {{ ageAt(resident?.birthDate, data.today) ?? '—' }} 岁 · {{ application.careLevel }}
          </dd>
          <dt>照护需求</dt>
          <dd>{{ application.careNeed }}</dd>
          <dt>期望入住</dt>
          <dd>{{ application.expectedOn }}</dd>
          <dt>申请状态</dt>
          <dd>{{ applicationStatusNames[application.status] }}</dd>
          <dt>评估结论</dt>
          <dd>{{ application.assessment || '尚未评估' }}</dd>
          <dt>评估人</dt>
          <dd>
            {{ application.assessedBy || '—' }}
            {{ application.assessedAt ? '· ' + beijingDateTime(application.assessedAt) : '' }}
          </dd>
          <dt>分配床位</dt>
          <dd>{{ bedName(application.bedId) }}</dd>
          <dt>入住 / 退住</dt>
          <dd>{{ application.admittedOn || '—' }} / {{ application.dischargedOn || '—' }}</dd>
          <dt>缴费方式</dt>
          <dd>{{ application.payment || '—' }}</dd>
        </dl>
        <div class="care-timeline" v-if="records.length">
          <div v-for="item in records" :key="item.id">
            <span>{{ beijingDateTime(item.recordedAt) }}</span>
            <b>{{ item.recordedBy }}</b>
            <p>{{ item.content }}</p>
          </div>
        </div>
        <p v-else>没有照护记录。</p>
      </template>

      <p class="alert" role="alert" v-if="error">{{ error }}</p>
      <p class="care-note" v-if="bedRow && type === '床位状态'">
        当前状态：{{ bedStatusNames[bedRow.status] }}
      </p>
      <div class="actions">
        <button type="button" :disabled="busy" @click="emit('close')">
          {{ button ? '取消' : '关闭窗口' }}
        </button>
        <button class="primary" v-if="button" :disabled="busy || blocked" type="submit">
          {{ button }}
        </button>
      </div>
    </form>
  </dialog>
</template>
