/** Gmail displays app passwords in four groups; spaces are not part of the credential. */
export function normalizeSmtpPassword(host: string, password: string): string {
  if (host.trim().toLowerCase() !== 'smtp.gmail.com') return password
  const compact = password.replace(/\s/g, '')
  return /^[a-z]{16}$/i.test(compact) ? compact : password
}

/** Keep server responses and credentials out of API payloads and logs. */
export function smtpFailureDetails(error: any, host: string) {
  const responseCode = Number(error?.responseCode)
  const smtpStatus = responseCode >= 400 && responseCode <= 599 ? responseCode : undefined
  const enhancedStatus = String(error?.response || '').match(/\b[245]\.\d{1,3}\.\d{1,3}\b/)?.[0]
  const gmail = host.trim().toLowerCase() === 'smtp.gmail.com'
  if (error?.code === 'EAUTH') {
    const appPasswordRequired = gmail && (smtpStatus === 534 || enhancedStatus === '5.7.9')
    return {
      errorCode: appPasswordRequired ? 'SMTP_APP_PASSWORD_REQUIRED' : 'SMTP_AUTH_FAILED',
      error: appPasswordRequired
        ? 'Gmail 要求应用专用密码。请在 SMTP 用户名对应的 Google 账号中生成后保存。'
        : gmail
          ? 'Gmail 拒绝了发件账号认证。请确认应用专用密码由 SMTP 用户名对应的 Google 账号生成。'
          : '邮件服务器拒绝了发件账号认证，请核对 SMTP 用户名和对应密码。',
      smtpStatus, enhancedStatus,
    }
  }
  return {
    errorCode: 'SMTP_SEND_FAILED',
    error: '邮件发送失败，请检查 SMTP 连接配置；投递状态以服务器记录为准。',
    smtpStatus, enhancedStatus,
  }
}
