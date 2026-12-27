<script setup lang="ts">
import { onUnmounted, ref } from 'vue'
import { BedDouble } from '@lucide/vue'
import {
  applicationCode,
  applicationStatusNames,
  bedLabel,
  beijingDate,
  beijingDateTime,
  type CareSelfData,
} from '../../../shared/care.ts'
import { request } from '../../api.ts'
import './care.css'

const data = ref<CareSelfData>()
const error = ref('')
const date = (value: string | null) => (value ? beijingDate(value) : '—')
const bedName = (id: number | null) => {
  const bed = data.value?.beds.find((item) => item.id === id)
  return bed ? bedLabel(bed) : '未分配'
}
const records = (id: number) =>
  data.value?.records.filter((item) => item.applicationId === id) ?? []

async function refresh() {
  error.value = ''
  try {
    data.value = await request<CareSelfData>('care/mine')
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载失败'
  }
}
void refresh()
const timer = setInterval(() => {
  if (!document.hidden) void refresh()
}, 30000)
onUnmounted(() => clearInterval(timer))
</script>

<template>
  <div class="care">
    <div class="heading">
      <h1>我的床位</h1>
    </div>
    <div class="alert" v-if="error" role="alert">
      {{ error }} <button @click="refresh">重试</button>
    </div>
    <div v-if="!data && !error">正在加载床位进度…</div>
    <template v-if="data">
      <section v-if="!data.applications.length" class="panel care-self-empty">
        <BedDouble :size="34" />
        <b>暂无床位申请</b>
        <span>请携带居民档案到颐养中心窗口登记，申请进度会显示在这里。</span>
      </section>
      <section v-for="row in data.applications" :key="row.id" class="panel care-self-card">
        <div class="care-line">
          <h2>
            {{ applicationCode(row) }}
            <span class="tag" :class="row.status">{{ applicationStatusNames[row.status] }}</span>
          </h2>
          <small class="care-muted">提交 {{ date(row.createdAt) }}</small>
        </div>
        <dl class="care-info">
          <dt>护理等级</dt>
          <dd>{{ row.careLevel }}</dd>
          <dt>照护需求</dt>
          <dd>{{ row.careNeed }}</dd>
          <dt>期望入住</dt>
          <dd>{{ row.expectedOn }}</dd>
          <dt>评估结论</dt>
          <dd>{{ row.assessment || '待评估' }}</dd>
          <dt>安排床位</dt>
          <dd>{{ bedName(row.bedId) }}</dd>
          <dt>入住 / 退住</dt>
          <dd>{{ row.admittedOn || '—' }} / {{ row.dischargedOn || '—' }}</dd>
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
        <p v-else class="care-muted">暂无记录。</p>
      </section>
      <p class="care-foot" v-if="data.applications.length">
        如需修改申请或办理退住，请联系颐养中心工作人员。
      </p>
    </template>
  </div>
</template>
