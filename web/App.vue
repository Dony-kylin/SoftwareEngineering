<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import type { SessionState } from '../shared/access.ts'
import Login from './modules/base/Login.vue'
import Workspace from './Workspace.vue'
import { request } from './api.ts'

const state = ref<SessionState>()
const error = ref('')
let sequence = 0
async function refresh() {
  const id = ++sequence
  try {
    const current = await request<SessionState>('auth/session')
    if (id === sequence) {
      state.value = current
      error.value = ''
    }
  } catch {
    if (id === sequence) error.value = '无法连接社区服务，请检查后端。'
  }
}
// 切换账号后卸载整个工作台，清除前一个用户的缓存和弹窗。
const channel = new BroadcastChannel('community-login')
function changed() {
  state.value = undefined
  channel.postMessage('changed')
  void refresh()
}
function expired() {
  sequence++
  state.value = { needsSetup: false, user: null }
}
channel.onmessage = () => {
  state.value = undefined
  void refresh()
}
onMounted(() => {
  window.addEventListener('session-expired', expired)
  window.addEventListener('focus', refresh)
  void refresh()
})
const timer = setInterval(() => {
  if (state.value?.user) void refresh()
}, 30000)
onUnmounted(() => {
  clearInterval(timer)
  window.removeEventListener('session-expired', expired)
  window.removeEventListener('focus', refresh)
  channel.close()
})
</script>
<template>
  <div v-if="error" class="alert" role="alert">
    {{ error }} <button @click="refresh">重试</button>
  </div>
  <Workspace v-else-if="state?.user" :viewer="state.user" :key="state.user.id" @logout="changed" />
  <Login v-else-if="state" :setup="state.needsSetup" @signed-in="changed" />
  <main v-else>正在连接社区服务…</main>
</template>
