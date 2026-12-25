/** 按 GB 11643 的号码结构与校验码检查录入错误，不核实真实身份或区划沿革。 */
export function parseIdentity(
  value: string,
): { error: string } | { number: string; sex: '1' | '2'; birthDate: string } {
  const number = value.trim().toUpperCase()
  if (!/^[1-9]\d{16}[0-9X]$/.test(number))
    return { error: '身份证号须为 18 位，末位可为 X' } as const

  const birthDate = number.slice(6, 10) + '-' + number.slice(10, 12) + '-' + number.slice(12, 14)
  const date = new Date(birthDate + 'T00:00:00Z')
  const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10)
  if (
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 10) !== birthDate ||
    birthDate < '1900-01-01' ||
    birthDate > today
  ) {
    return { error: '身份证中的出生日期无效或超出登记范围' } as const
  }
  const weights = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2]
  const sum = weights.reduce((total, w, i) => total + w * Number(number[i]), 0)
  if ('10X98765432'[sum % 11] !== number[17])
    return { error: '身份证校验码错误，请核对号码' } as const
  const sex = Number(number[16]) % 2 === 1 ? '1' : '2'
  return { number, sex, birthDate } as const
}
