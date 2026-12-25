<script setup lang="ts">
import { ref, computed } from 'vue'
import { HousePlus, ArrowRight, MapPin } from '@lucide/vue'
import { send } from '../../api.ts'
const props = defineProps<{ setup: boolean }>()
const emit = defineEmits<{ signedIn: [] }>()
const registering = ref(false)
const mode = computed(() => (props.setup ? 'setup' : registering.value ? 'register' : 'login'))
const username = ref(''),
  password = ref(''),
  displayName = ref(''),
  confirm = ref('')
const error = ref(''),
  notice = ref(''),
  busy = ref(false)
function toggle() {
  registering.value = !registering.value
  error.value = notice.value = password.value = confirm.value = ''
}
async function submit() {
  error.value = notice.value = ''
  if (mode.value !== 'login' && confirm.value !== password.value) {
    error.value = '两次输入的密码不一致'
    return
  }
  busy.value = true
  try {
    await send('auth/' + mode.value, {
      username: username.value,
      password: password.value,
      displayName: displayName.value,
    })
    if (registering.value) {
      toggle()
      notice.value = '申请已提交。请联系系统管理员，绑定居民档案并审核通过后再登录。'
    } else emit('signedIn')
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <div class="entry">
    <section class="panel gate">
      <div class="intro">
        <div class="brand">
          <span class="logo"><HousePlus /></span>邻里<span>智慧社区</span>
        </div>
        <div class="place"><MapPin :size="16" />青禾社区 · 演示环境</div>
      </div>
      <form @submit.prevent="submit">
        <h1>{{ setup ? '创建系统管理员' : registering ? '居民注册' : '账号登录' }}</h1>
        <p>
          {{
            setup
              ? '首次使用，请为本机数据库设置管理员账号。'
              : registering
                ? '仅使用虚构资料，注册申请需由管理员审核。'
                : '使用社区账号进入你的工作台。'
          }}
        </p>
        <label v-if="mode !== 'login'"
          >姓名<input
            v-model.trim="displayName"
            maxlength="32"
            required
            placeholder="请输入显示姓名"
        /></label>
        <label
          >账号<input
            v-model.trim="username"
            required
            minlength="3"
            maxlength="32"
            autocomplete="username"
            placeholder="字母、数字、点、下划线或短横线"
        /></label>
        <label
          >密码<input
            v-model="password"
            required
            type="password"
            :autocomplete="mode === 'login' ? 'current-password' : 'new-password'"
            minlength="10"
            maxlength="128"
            placeholder="请输入 10 至 128 位密码"
        /></label>
        <label v-if="mode !== 'login'"
          >确认密码<input
            v-model="confirm"
            required
            type="password"
            autocomplete="new-password"
            placeholder="再次输入密码"
        /></label>
        <p v-if="error" class="alert" role="alert">{{ error }}</p>
        <p v-if="notice" role="status">{{ notice }}</p>
        <button class="primary" :disabled="busy">
          {{ busy ? '提交中…' : setup ? '创建并登录' : registering ? '提交注册申请' : '登录'
          }}<ArrowRight :size="17" />
        </button>
        <button v-if="!setup" type="button" class="switch" :disabled="busy" @click="toggle">
          {{ registering ? '返回登录' : '居民注册' }}
        </button>
      </form>
    </section>
  </div>
</template>
<style scoped>
.entry {
  min-height: 100dvh;
  display: grid;
  place-items: center;
  padding: 24px;
  background: linear-gradient(130deg, #eaf6f2, #f4f7fc);
}
.gate {
  display: grid;
  grid-template-columns: 1fr 1fr;
  width: min(900px, 100%);
  box-shadow: 0 18px 64px #15453b10;
}
.intro {
  background:
    url('../../community.svg') center bottom / 114% auto no-repeat,
    linear-gradient(140deg, #e5f8ef, #b7e7dc);
  padding: 34px 40px;
}
.brand {
  padding: 0;
  min-height: 48px;
}
.place {
  display: flex;
  align-items: center;
  gap: 6px;
  color: #42756c;
  margin-top: 14px;
}
form {
  padding: 48px;
}
.primary {
  width: 100%;
}
.switch {
  margin: 20px auto 0;
  color: var(--green);
}
p[role='status'] {
  color: var(--green);
}
@media (max-width: 760px) {
  .entry {
    padding: 14px;
  }
  .gate {
    grid-template-columns: 1fr;
    max-width: 440px;
  }
  .intro {
    padding: 18px 24px;
    background-size: 44%, cover;
    background-position: right bottom;
  }
  .place {
    margin-top: 2px;
    font-size: 12px;
  }
  form {
    padding: 26px;
  }
}
</style>
