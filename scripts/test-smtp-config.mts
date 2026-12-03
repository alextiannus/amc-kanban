import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { normalizeSmtpPassword } from '../src/lib/smtpCredentials.ts'

const code = ts.transpileModule(readFileSync('src/app/api/admin/system-config/route.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText

async function fixture(body: Record<string, unknown>) {
  const current = { id: 'default', smtpHost: 'smtp.gmail.com', smtpPort: 465, smtpUser: 'sender@example.com', smtpFrom: 'sender@example.com', smtpPassword: 'old-test-only-password' }
  let written: any, audit: any
  const modules: any = {
    'next/server': { NextResponse: { json: (data: any, options?: any) => ({ data, status: options?.status ?? 200 }) } },
    '@/lib/auth': { getSession: async () => ({ user: { id: 'test-admin', email: 'admin@example.com' } }) },
    '@/lib/prisma': { prisma: {
      systemConfig: { update: async ({ data }: any) => { written = data; return { ...current, ...data } } },
      auditLog: { create: async ({ data }: any) => { audit = data } },
    } },
    '@/lib/systemConfig': { ensureSystemConfig: async () => current },
    '@/lib/asset-analysis/content': {},
    '@/lib/amcOperator': { isAmcOperator: () => true },
    '@/lib/smtpCredentials': { normalizeSmtpPassword },
  }
  const exports: any = {}
  vm.runInNewContext(code, { exports, require: (name: string) => { assert.ok(name in modules, name); return modules[name] } })
  const result = await exports.PATCH({ json: async () => body })
  const get = await exports.GET()
  return { result, get, written, audit }
}

test('saving unrelated settings preserves the stored credential and only returns its mask', async () => {
  const f = await fixture({ smtpFromName: 'AI Marketing Crew' })
  assert.ok(!('smtpPassword' in f.written))
  assert.equal(f.result.data.smtpPassword, '••••••••')
  assert.equal(f.get.data.smtpPassword, '••••••••')
  assert.ok(!JSON.stringify([f.result, f.get, f.audit]).includes('old-test-only-password'))
})

test('new Gmail app password replaces the old value and copied groups are normalized', async () => {
  const f = await fixture({ smtpPassword: 'abcd efgh ijkl mnop' })
  assert.equal(f.written.smtpPassword, 'abcdefghijklmnop')
  assert.equal(f.audit.oldValue.smtpPassword, '••••••••')
  assert.equal(f.audit.newValue.smtpPassword, '••••••••')
  assert.ok(!JSON.stringify([f.result, f.audit]).includes('abcdefghijklmnop'))
})

test('legacy masked payload preserves the original secret; non-Gmail passwords retain spaces', async () => {
  const masked = await fixture({ smtpPassword: '••••••••' })
  assert.equal(masked.written.smtpPassword, 'old-test-only-password')
  const custom = await fixture({ smtpHost: 'smtp.example.com', smtpPassword: 'abcd efgh ijkl mnop' })
  assert.equal(custom.written.smtpPassword, 'abcd efgh ijkl mnop')
})
