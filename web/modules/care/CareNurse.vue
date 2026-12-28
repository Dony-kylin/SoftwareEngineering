<script setup lang="ts">
import { onUnmounted, ref } from 'vue'
import { HeartPulse } from '@lucide/vue'
import type { ScopedDirectory } from '../../../shared/community.ts'
import {
  applicationCode,
  bedLabel,
  beijingDateTime,
  type CareNurseData,
} from '../../../shared/care.ts'
import { loadNurse, submit } from './model.ts'
import './care.css'

const props = defineProps<{ directory: ScopedDirectory }>()
const data = ref<CareNurseData>()
const error = ref('')
const notice = ref('')
const drafts = ref<Record<number, string>>({})
const saving = ref<number | null>(null)

const resident = (id: number) => props.directory.residents.find((item) => item.id === id)
const bedName = (id: number | null) => {
  const bed = data.value?.beds.find((item) => item.id === id)
  return bed ? bedLabel(bed) : '—'
}
const records = (id: number) =>
  data.value?.records.filter((item) => item.applicationId === id) ?? []

async function refresh() {
  error.value = ''
  try {
    data.value = await loadNurse()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载失败'
  }
}
void refresh()
const timer = setInterval(() => {
  if (!document.hidden) void refresh()
}, 30000)
onUnmounted(() => clearInterval(timer))

async function save(id: number) {
  const content = drafts.value[id]?.trim()
  if (!content || saving.value !== null) return
  saving.value = id
  error.value = ''
  try {
    await submit(`applications/${id}/records`, { content })
    drafts.value[id] = ''
    await refresh()
    notice.value = '照护记录已保存。'
    setTimeout(() => (notice.value = ''), 3000)
  } catch (e) {
    error.value = e instanceof Error ? e.message : '保存失败，请重试'
  } finally {
    saving.value = null
  }
}
</script>

<template>
  <div class="care">
    <div class="heading">
      <h1>照护记录</h1>
    </div>
    <div class="alert" v-if="error" role="alert">
      {{ error }} <button @click="refresh">重试</button>
    </div>
    <div class="care-feedback" v-if="notice" role="status">
      {{ notice }} <button @click="notice = ''">知道了</button>
    </div>
    <div v-if="!data && !error">正在加载在住居民…</div>
    <template v-if="data">
      <section v-if="!data.applications.length" class="panel care-self-empty">
        <HeartPulse :size="34" />
        <b>当前没有在住居民</b>
        <span>床位办理入住后，居民会出现在这里，供照护员记录日常照护。</span>
      </section>
      <section v-for="row in data.applications" :key="row.id" class="panel care-nurse-card">
        <div class="care-line">
          <h2>
            {{ resident(row.residentId)?.name ?? '居民 R' + row.residentId }}
            <span class="tag admitted">已入住</span>
          </h2>
          <small class="care-muted">{{ applicationCode(row) }}</small>
        </div>
        <dl class="care-info">
          <dt>床位</dt>
          <dd>{{ bedName(row.bedId) }}</dd>
          <dt>入住日期</dt>
          <dd>{{ row.admittedOn || '—' }}</dd>
          <dt>护理等级</dt>
          <dd>{{ row.careLevel }}</dd>
          <dt>缴费方式</dt>
          <dd>{{ row.payment || '—' }}</dd>
        </dl>
        <div class="care-timeline" v-if="records(row.id).length">
          <div v-for="item in records(row.id)" :key="item.id">
            <span>{{ beijingDateTime(item.recordedAt) }}</span>
            <b>{{ item.recordedBy }}</b>
            <p>{{ item.content }}</p>
          </div>
        </div>
        <p v-else class="care-muted">暂无照护记录。</p>
        <form class="care-record-form" @submit.prevent="save(row.id)">
          <label>
            新增照护记录
            <textarea
              v-model="drafts[row.id]"
              rows="3"
              maxlength="500"
              required
              placeholder="例如：上午协助洗浴，午餐进食正常，血压 128/76 mmHg"
            ></textarea>
          </label>
          <button
            class="primary"
            type="submit"
            :disabled="saving !== null || !drafts[row.id]?.trim()"
          >
            保存记录
          </button>
        </form>
      </section>
      <p class="care-foot" v-if="data.applications.length">
        照护员不能修改床位、评估结论或退住状态，如有变化请联系颐养中心管理员。
      </p>
    </template>
  </div>
</template>
