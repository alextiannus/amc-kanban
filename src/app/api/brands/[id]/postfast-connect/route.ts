import { authenticateRequest } from '@/lib/auth-v2'
import { canWriteBrandProject } from '@/lib/brandAccess'
import { postfastFetchAccounts, postfastGenerateConnectLink } from '@/lib/integrations/postfast'
import { createPostFastConnectReturn, isPostFastConnectPlatform, verifyPostFastConnectReturn } from '@/lib/postfastConnectState'
import { prisma } from '@/lib/prisma'
import { allows } from '@/lib/role-permissions/store'
import { SocialAccountBindingError, syncConfirmedPostFastAccount } from '@/lib/socialAccountBinding'

function json(body: object, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
}

function isConnectUrl(value?: string) {
  try {
    const url = new URL(value ?? '')
    return url.origin === 'https://app.postfa.st' && !url.username && !url.password &&
      url.pathname === '/connect' && Boolean(url.searchParams.get('token'))
  } catch {
    return false
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
    return json({ code: 'INVALID_REQUEST' }, 415)
  }
  const principal = await authenticateRequest(request)
  if (!principal || principal.source !== 'session' || principal.actorType !== 'HUMAN') {
    return json({ code: 'SIGN_IN_REQUIRED' }, 401)
  }
  const { id: brandId } = await params
  if (!await allows(principal, 'brand.update') || !await canWriteBrandProject(brandId, principal.userId)) {
    return json({ code: 'ACCESS_DENIED' }, 403)
  }
  const body = await request.json().catch(() => null)
  const { action, platform, state, externalId, accountId } = body ?? {}
  if (!isPostFastConnectPlatform(platform) || (action !== 'start' && action !== 'confirm')) {
    return json({ code: 'INVALID_REQUEST' }, 400)
  }
  if (action === 'confirm' && (
    typeof state !== 'string' || state.length > 2048 || typeof externalId !== 'string' ||
    typeof accountId !== 'string' || !accountId.trim() || accountId.length > 128
  )) {
    return json({ code: 'INVALID_RETURN' }, 400)
  }

  const brand = await prisma.brand.findUnique({ where: { id: brandId }, select: { postfastApiKey: true } })
  if (!brand?.postfastApiKey) return json({ code: 'POSTFAST_NOT_CONFIGURED' }, 422)

  try {
    if (action === 'start') {
      const options = await createPostFastConnectReturn(principal.userId, brandId, platform, brand.postfastApiKey)
      const link = await postfastGenerateConnectLink(brand.postfastApiKey, {
        ...options,
        platforms: [platform],
        skipConnectPage: true,
        expiryDays: 1,
      })
      if (!link.success || !isConnectUrl(link.connectUrl)) return json({ code: 'LINK_FAILED' }, 502)
      return json({ connectUrl: link.connectUrl })
    }

    if (!await verifyPostFastConnectReturn(state, principal.userId, brandId, platform, externalId, brand.postfastApiKey)) {
      return json({ code: 'INVALID_RETURN' }, 400)
    }
    const result = await postfastFetchAccounts(brand.postfastApiKey, 8_000)
    if (!result.success) return json({ code: 'SYNC_FAILED' }, 502)
    const matches = result.accounts.filter(account => account.id === accountId)
    if (matches.length > 1 || (matches[0] && matches[0].platform !== platform)) {
      return json({ code: 'INVALID_RETURN' }, 400)
    }
    const remote = matches[0]
    if (!remote || remote.connectionStatus !== 'CONNECTED' || remote.disabledReason) {
      return json({ code: 'SYNC_PENDING' }, 409)
    }
    const account = await syncConfirmedPostFastAccount(brandId, brand.postfastApiKey, remote)
    return json({ account })
  } catch (error) {
    if (error instanceof SocialAccountBindingError && ['ACCOUNT_UNBOUND', 'POSTFAST_WORKSPACE_CHANGED'].includes(error.code)) {
      return json({ code: 'ACCOUNT_UNBOUND' }, 409)
    }
    console.error('[PostFast connect]', action, brandId, error instanceof Error ? error.name : 'UnknownError')
    return json({ code: action === 'start' ? 'LINK_FAILED' : 'SYNC_FAILED' }, 502)
  }
}
