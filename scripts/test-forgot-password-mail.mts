import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

const code = ts.transpileModule(readFileSync('src/app/api/auth/forgot-password/route.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText

async function fixture(exists: boolean) {
  const tasks: Array<() => Promise<void>> = [], logs: unknown[] = []
  let sent = 0, created = 0
  const modules: any = {
    'next/server': { after: (task: () => Promise<void>) => tasks.push(task), NextResponse: { json: (data: any) => ({ data }) } },
    crypto: { default: { randomBytes: () => ({ toString: () => 'fake-test-token' }) } },
    '@/lib/prisma': { prisma: {
      user: { findFirst: async () => exists ? { id: 'test-user', email: 'user@example.com', nickname: 'Test' } : null },
      passwordResetToken: { updateMany: async () => {}, create: async () => { created++ } },
    } },
    '@/lib/email': { sendResetPasswordLinkEmail: async () => { sent++; return { success: false, errorCode: 'SMTP_AUTH_FAILED', smtpStatus: 535, deliveryState: 'NOT_SENT' } } },
  }
  const exports: any = {}
  vm.runInNewContext(code, {
    exports, require: (name: string) => { assert.ok(name in modules, name); return modules[name] },
    URL, Date, process: { env: { NODE_ENV: 'production' } },
    console: { error: (...args: unknown[]) => logs.push(args) },
  })
  const result = await exports.POST({ url: 'https://amc.example.com/api/auth/forgot-password', headers: { get: () => null }, json: async () => ({ email: 'user@example.com' }) })
  assert.equal(sent, 0)
  for (const task of tasks) await task()
  return { result, tasks, logs, sent, created }
}

test('forgot-password queues mail in the request lifecycle and safely records SMTP failure', async () => {
  const f = await fixture(true)
  assert.equal(f.tasks.length, 1)
  assert.equal(f.created, 1)
  assert.equal(f.sent, 1)
  assert.equal(f.result.data.ok, true)
  assert.match(JSON.stringify(f.logs), /SMTP_AUTH_FAILED/)
  assert.ok(!JSON.stringify(f.logs).includes('fake-test-token'))
  assert.ok(!JSON.stringify(f.logs).includes('user@example.com'))
})

test('unregistered accounts keep the same response without generating tokens or sending mail', async () => {
  const existing = await fixture(true), missing = await fixture(false)
  assert.equal(JSON.stringify(existing.result), JSON.stringify(missing.result))
  assert.equal(missing.created, 0)
  assert.equal(missing.sent, 0)
  assert.equal(missing.tasks.length, 0)
})
