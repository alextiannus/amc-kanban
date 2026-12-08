#!/usr/bin/env node
import assert from 'node:assert/strict'
import { bindingTestDb } from './helpers/social-account-test-db.mts'
import { readFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'

const PORT = 4017
const API_KEY = 'pf_test_mock_key'
const BASE_URL = `http://127.0.0.1:${PORT}`

type SeenRequest = {
  method: string
  url: string
  headers: IncomingMessage['headers']
  body: any
}

const seen: SeenRequest[] = []

function readBody(req: IncomingMessage): Promise<any> {
  return new Promise((resolve) => {
    let raw = ''
    req.on('data', (chunk) => { raw += chunk })
    req.on('end', () => {
      if (!raw) return resolve(null)
      try {
        resolve(JSON.parse(raw))
      } catch {
        resolve(raw)
      }
    })
  })
}

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(body))
}

async function startMockPostFast() {
  const server = createServer(async (req, res) => {
    const url = req.url || '/'
    const method = req.method || 'GET'
    const body = await readBody(req)
    seen.push({ method, url, headers: req.headers, body })

    if (req.headers['pf-api-key'] !== API_KEY && !url.startsWith('/upload/') && !url.startsWith('/cdn/')) {
      return json(res, 401, { message: 'missing pf-api-key' })
    }

    if (method === 'GET' && url.startsWith('/social-media/my-social-accounts')) {
      return json(res, 200, [
        {
          id: 'pf_acc_instagram',
          platform: 'INSTAGRAM',
          platformUsername: 'amc_store',
          displayName: 'AMC Store',
          isConnected: true,
          connectionStatus: 'CONNECTED',
          inboxCapable: true,
          followerCountUpdatedAt: '2026-09-05T00:00:00.000Z',
        },
        {
          id: 'pf_acc_video',
          platform: 'TIKTOK',
          platformUsername: '@video_store',
          displayName: 'Video Store',
          isConnected: true,
          connectionStatus: 'CONNECTED',
        },
        {
          id: 'pf_acc_google',
          platform: 'GOOGLE',
          platformUsername: 'amc_maps',
          displayName: 'AMC Google Business',
          isConnected: true,
        },
        {
          id: 'pf_acc_facebook',
          platform: 'FACEBOOK',
          platformUsername: 'amc_store_fb',
          displayName: 'AMC Store Facebook',
          isConnected: true,
        },
        {
          id: 'pf_acc_disabled',
          platform: 'THREADS',
          platformUsername: 'disabled_store',
          displayName: 'Disabled Store',
          isConnected: false,
          connectionStatus: 'DISABLED',
          disabledReason: 'Threads connection expired',
        },
      ])
    }

    if (method === 'GET' && url === '/social-media/pf_acc_google/gbp-locations') {
      return json(res, 200, [
        {
          locationId: 'gbp_location_001',
          name: 'AMC Google Business Location',
          address: '1 Test Street',
        },
      ])
    }

    if (method === 'GET' && url === '/social-media/pf_acc_instagram/follower-history') {
      return json(res, 200, { series: [{ capturedAt: '2026-09-04T00:00:00.000Z', followerCount: 120 }] })
    }

    if (method === 'GET' && url === '/social-media/search-places?q=Marina%20Bay') {
      return json(res, 200, [{ id: 'place_1', name: 'Marina Bay', city: 'Singapore' }])
    }

    if (method === 'GET' && url === '/social-media/pf_acc_video/tiktok-sounds') {
      return json(res, 200, [{ musicSoundId: 'sound_1', name: 'Commercial sound', artist: 'PostFast' }])
    }

    if (method === 'POST' && url === '/social-media/connect-link') {
      return json(res, 201, {
        connectUrl: 'https://app.postfa.st/connect?token=fresh-test-token',
      })
    }

    if (method === 'POST' && url === '/file/get-signed-upload-urls') {
      assert.equal(body.count, 1)
      assert.equal(body.contentType, 'video/mp4')
      return json(res, 200, {
        urls: [
          {
            uploadUrl: `${BASE_URL}/upload/video-key`,
            storageKey: 'video/reel-key',
            fileToken: 'video/reel-key',
          },
        ],
      })
    }

    if (method === 'PUT' && url === '/upload/video-key') {
      res.writeHead(200)
      res.end()
      return
    }

    if (method === 'GET' && url === '/cdn/octet-video.mp4') {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' })
      res.end(Buffer.from('video'))
      return
    }

    if (method === 'POST' && url === '/social-posts') {
      const post = body?.posts?.[0]
      if (post.content.startsWith('Carousel test')) {
        const [, , platform, kind, count] = post.content.split(' ')
        assert.equal(body.posts.length, 1, 'a carousel must be one post')
        assert.equal(post.mediaItems.length, Number(count))
        assert.deepEqual(post.mediaItems.map((item: any) => item.sortOrder), Array.from({ length: Number(count) }, (_, i) => i))
        assert.deepEqual(post.mediaItems.map((item: any) => item.key), Array.from({ length: Number(count) }, (_, i) => `carousel/${kind === 'mixed' ? i === 0 ? 'image' : 'video' : kind}-${i}`))
        assert.deepEqual(post.mediaItems.map((item: any) => item.type), Array.from({ length: Number(count) }, (_, i) => kind === 'image' || kind === 'mixed' && i === 0 ? 'IMAGE' : 'VIDEO'))
        assert(post.mediaItems.every((item: any) => item.coverImageKey === undefined), 'a separate cover must not become a carousel slide')
        if (platform === 'instagram') assert.equal(body.controls.instagramPublishType, 'TIMELINE')
        return json(res, 201, { postIds: ['pf_carousel_test'] })
      }
      if (post.content.startsWith('AIGC test')) {
        return json(res, 201, { postIds: ['pf_aigc_test'] })
      }
      if (post.content === 'Facebook custom cover') {
        assert.equal(post.socialMediaId, 'pf_acc_facebook')
        assert.equal(body.controls.facebookContentType, 'REEL')
        assert.equal(post.mediaItems[0].key, 'video/reel-key')
        assert.equal(post.mediaItems[0].coverImageKey, 'image/cover.jpg')
        return json(res, 201, { postIds: ['pf_post_facebook_cover_001'] })
      }
      if (post.content === 'TikTok first-frame cover') {
        assert.equal(post.socialMediaId, 'pf_acc_video')
        assert.equal(post.mediaItems[0].key, 'video/reel-key')
        assert.equal(post.mediaItems[0].coverTimestamp, '0')
        assert.equal(post.mediaItems[0].coverImageKey, undefined)
        return json(res, 201, { postIds: ['pf_post_tiktok_cover_001'] })
      }
      if (post.socialMediaId === 'pf_acc_google') {
        assert.equal(post.content, 'Google map update')
        assert.match(post.scheduledAt, /^\d{4}-\d{2}-\d{2}T/)
        assert.equal(body.controls.gbpLocationId, 'gbp_location_001')
        assert.equal(post.gbpLocationId, 'gbp_location_001')
        assert.equal(post.controls.gbpLocationId, 'gbp_location_001')
        return json(res, 200, {
          posts: [
            {
              id: 'pf_post_google_001',
              status: 'SCHEDULED',
              scheduledAt: post.scheduledAt,
              url: 'https://postfa.st/posts/pf_post_google_001',
            },
          ],
        })
      }

      assert.equal(post.socialMediaId, 'pf_acc_instagram')
      if (post.content === 'Instagram custom cover') {
        assert.equal(body.controls.instagramPublishType, 'REEL')
        assert.equal(post.mediaItems[0].key, 'video/reel-key')
        assert.equal(post.mediaItems[0].coverImageKey, 'image/cover.jpg')
        return json(res, 201, { postIds: ['pf_post_instagram_cover_001'] })
      }
      if (post.content === 'Image cover first') {
        assert.equal(body.controls?.instagramPublishType, 'TIMELINE')
        assert.equal(post.mediaItems.length, 2)
        assert.equal(post.mediaItems[0].key, 'image/cover.jpg')
        assert.equal(post.mediaItems[1].key, 'image/content.jpg')
        return json(res, 201, { postIds: ['pf_post_image_cover_001'] })
      }
      if (post.content === 'Relaxed image warning') {
        assert.equal(body.controls?.instagramPublishType, 'TIMELINE')
        assert.equal(post.mediaItems[0].key, 'image/oversized-photo.jpg')
        assert.equal(post.mediaItems[0].type, 'IMAGE')
        return json(res, 200, {
          posts: [
            {
              id: 'pf_post_warning_image_001',
              status: 'SCHEDULED',
              scheduledAt: post.scheduledAt,
              url: 'https://postfa.st/posts/pf_post_warning_image_001',
            },
          ],
        })
      }
      if (post.content === 'Instagram Story') {
        assert.equal(body.controls.instagramPublishType, 'STORY')
        assert.equal(post.mediaItems.length, 1)
        assert.equal(post.mediaItems[0].type, 'IMAGE')
        return json(res, 201, { postIds: ['pf_post_story_001'] })
      }
      if (post.content === 'Instagram advanced controls') {
        assert.deepEqual(body.controls, {
          instagramPublishType: 'REEL',
          firstComment: 'Pinned detail',
          instagramLocationId: 'place_1',
          instagramIsAiGenerated: true,
          instagramPostToGrid: true,
          instagramTrialReelStrategy: 'SS_PERFORMANCE',
        })
        return json(res, 201, { postIds: ['pf_post_instagram_controls_001'] })
      }
      if (post.content === 'Instagram default trial reel') {
        assert.deepEqual(body.controls, {
          instagramPublishType: 'REEL',
          instagramTrialReelStrategy: 'SS_PERFORMANCE',
        })
        return json(res, 201, { postIds: ['pf_post_instagram_default_trial_001'] })
      }
      assert.equal(body.controls.instagramPublishType, 'REEL')
      if (post.content === 'Opaque video key') {
        assert.equal(post.mediaItems[0].key, 'opaque-storage-key')
        assert.equal(post.mediaItems[0].type, 'VIDEO')
        return json(res, 200, {
          posts: [
            {
              id: 'pf_post_opaque_video_001',
              status: 'SCHEDULED',
              scheduledAt: post.scheduledAt,
              url: 'https://postfa.st/posts/pf_post_opaque_video_001',
            },
          ],
        })
      }

      if (post.content === 'Octet stream video URL') {
        assert.equal(post.mediaItems[0].key, 'video/reel-key')
        assert.equal(post.mediaItems[0].type, 'VIDEO')
        return json(res, 200, {
          posts: [
            {
              id: 'pf_post_octet_video_001',
              status: 'SCHEDULED',
              scheduledAt: post.scheduledAt,
              url: 'https://postfa.st/posts/pf_post_octet_video_001',
            },
          ],
        })
      }

      if (post.content === 'Relaxed video warning') {
        assert.equal(post.mediaItems[0].key, 'video/reel-key')
        assert.equal(post.mediaItems[0].type, 'VIDEO')
        return json(res, 200, {
          posts: [
            {
              id: 'pf_post_warning_video_001',
              status: 'SCHEDULED',
              scheduledAt: post.scheduledAt,
              url: 'https://postfa.st/posts/pf_post_warning_video_001',
            },
          ],
        })
      }

      if (post.content === 'Missing provider ID') {
        return json(res, 201, { postIds: [] })
      }

      assert.equal(post.content, 'Lunch special\n\n#amc #food')
      assert.match(post.scheduledAt, /^\d{4}-\d{2}-\d{2}T/)
      assert.equal(post.mediaItems[0].key, 'video/reel-key')
      assert.equal(post.mediaItems[0].type, 'VIDEO')
      return json(res, 201, {
        postIds: ['pf_post_scheduled_001'],
      })
    }

    if (method === 'GET' && url.startsWith('/social-posts?')) {
      const query = new URL(`${BASE_URL}${url}`).searchParams
      assert.equal(query.get('statuses'), 'SCHEDULED')
      assert.equal(query.get('platforms'), 'INSTAGRAM')
      assert.equal(query.get('page'), '0')
      return json(res, 200, {
        data: [
          {
            id: 'pf_post_scheduled_001',
            socialMediaId: 'pf_acc_instagram',
            platform: 'INSTAGRAM',
            content: 'Lunch special',
            status: 'SCHEDULED',
            scheduledAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
            mediaItems: [{ url: 'https://cdn.example.com/reel.mp4' }],
          },
        ],
        totalCount: 1,
        pageInfo: { hasNextPage: false },
      })
    }

    if (method === 'DELETE' && url === '/social-posts/pf_post_scheduled_001') {
      return json(res, 200, { success: true })
    }

    return json(res, 404, { message: `unhandled ${method} ${url}` })
  })

  await new Promise<void>((resolve) => server.listen(PORT, '127.0.0.1', resolve))
  return server
}

async function main() {
  const postfastRouteSource = readFileSync(new URL('../src/app/api/integrations/postfast/route.ts', import.meta.url), 'utf8')
  assert.match(postfastRouteSource, /function resolvePostfastAccountId/)
  assert.match(postfastRouteSource, /\{\s*id:\s*trimmedAccountId\s*\}/)
  assert.match(postfastRouteSource, /\{\s*postfastAccountId:\s*trimmedAccountId\s*\}/)
  const postfastSource = readFileSync(new URL('../src/lib/integrations/postfast.ts', import.meta.url), 'utf8')
  const mcpServerSource = readFileSync(new URL('../src/lib/partner/mcp/server.ts', import.meta.url), 'utf8')
  assert.match(postfastSource, /function defaultInstagramPublishTypeForMedia/)
  assert.match(postfastSource, /return isSingleVideo \? 'REEL' : 'TIMELINE'/)
  assert.match(mcpServerSource, /omit to let AMC auto-select by media type/)

  process.env.POSTFAST_BASE_URL = BASE_URL
  const db = bindingTestDb()
  db.reset({ brands: [{ id: 'brand', postfastApiKey: API_KEY }], drafts: [], audit: [], accounts: [
    { id: 'local-instagram', postfastAccountId: 'pf_acc_instagram', platformId: 'instagram', handle: 'amc_store' },
    { id: 'local-facebook', postfastAccountId: 'pf_acc_facebook', platformId: 'facebook', handle: 'amc_store_fb' },
    { id: 'local-tiktok', postfastAccountId: 'pf_acc_video', platformId: 'tiktok', handle: '@video_store' },
    { id: 'local-google', postfastAccountId: 'pf_acc_google', platformId: 'google', handle: 'amc_maps' },
    { id: 'local-disabled', postfastAccountId: 'pf_acc_disabled', platformId: 'threads', handle: 'disabled_store' },
  ].map(account => ({ ...account, brandId: 'brand', unboundAt: null })) })
  ;(globalThis as any).prisma = db.db
  const postfast = await import('../src/lib/integrations/postfast.ts')
  const publishMedia = await import('../src/lib/publishMedia.ts')
  const server = await startMockPostFast()

  try {
    const validReelMetadata = {
      kind: 'video' as const,
      mimeType: 'video/mp4',
      sizeBytes: 10,
      width: 1080,
      height: 1920,
      container: 'MPEG-4',
      videoCodec: 'h264',
      audioCodec: 'aac',
      frameRate: 30,
      durationSeconds: 30,
      videoBitrate: 8_000_000,
      audioSampleRate: 48_000,
    }
    const accounts = await postfast.postfastFetchAccounts(API_KEY)
    assert.equal(accounts.success, true)
    assert.equal(accounts.accounts.length, 5)
    assert.equal(accounts.accounts[0].platformId, 'instagram')
    assert.equal(accounts.accounts[0].profileUrl, 'https://www.instagram.com/amc_store/')
    assert.equal(accounts.accounts[0].connectionStatus, 'CONNECTED')
    assert.equal(accounts.accounts[0].inboxCapable, true)
    assert.equal(accounts.accounts[4].connectionStatus, 'DISABLED')

    const followerHistory = await postfast.postfastGetFollowerHistory(API_KEY, 'pf_acc_instagram')
    assert.deepEqual(followerHistory.history, [{ capturedAt: '2026-09-04T00:00:00.000Z', followerCount: 120 }])
    const places = await postfast.postfastSearchPlaces(API_KEY, 'Marina Bay')
    assert.deepEqual(places.places, [{ id: 'place_1', name: 'Marina Bay' }])
    const sounds = await postfast.postfastGetTikTokSounds(API_KEY, 'pf_acc_video')
    assert.deepEqual(sounds.sounds, [{ musicSoundId: 'sound_1', name: 'Commercial sound', authorName: 'PostFast' }])

    const disabledPublish = await postfast.postfastPublish({
      apiKey: API_KEY,
      platform: 'threads',
      accountId: 'pf_acc_disabled',
      caption: 'Disabled Threads',
      mediaItems: [{ storageKey: 'video/reel-key', metadata: validReelMetadata }],
      scheduledAt: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
    })
    assert.equal(disabledPublish.code, 'POSTFAST_ACCOUNT_DISABLED')

    const connectLink = await postfast.postfastGenerateConnectLink(API_KEY, { label: 'AMC Store' })
    assert.equal(connectLink.success, true)
    assert.equal(connectLink.connectUrl, 'https://app.postfa.st/connect?token=fresh-test-token')
    assert.deepEqual(seen.at(-1)?.body, { label: 'AMC Store' })

    const { createPostFastConnectReturn, verifyPostFastConnectReturn } = await import('../src/lib/postfastConnectState.ts')
    process.env.JWT_SECRET = 'postfast-integration-test-secret'
    process.env.MM_PUBLIC_URL = 'https://mm.test'
    for (const platform of ['INSTAGRAM', 'TIKTOK'] as const) {
      const start = await createPostFastConnectReturn('merchant', 'brand', platform, API_KEY)
      const redirect = new URL(start.redirectUrl)
      assert.equal(redirect.origin + redirect.pathname, 'https://mm.test/dashboard')
      assert.equal(redirect.searchParams.get('sub'), 'brand_story')
      assert.equal(redirect.searchParams.get('brandId'), 'brand')
      const state = redirect.searchParams.get('postfastState')!
      assert(await verifyPostFastConnectReturn(state, 'merchant', 'brand', platform, start.externalId, API_KEY))
      assert.equal(await verifyPostFastConnectReturn(state, 'other-user', 'brand', platform, start.externalId, API_KEY), false)
      assert.equal(await verifyPostFastConnectReturn(state, 'merchant', 'other-brand', platform, start.externalId, API_KEY), false)
      assert.equal(await verifyPostFastConnectReturn(state, 'merchant', 'brand', 'FACEBOOK', start.externalId, API_KEY), false)
      assert.equal(await verifyPostFastConnectReturn(state, 'merchant', 'brand', platform, 'other-return', API_KEY), false)
      assert.equal(await verifyPostFastConnectReturn(state, 'merchant', 'brand', platform, start.externalId, 'rotated-key'), false)
      const options = { ...start, platforms: [platform] as [typeof platform], skipConnectPage: true as const, expiryDays: 1 }
      const direct = await postfast.postfastGenerateConnectLink(API_KEY, options)
      assert.equal(direct.connectUrl, connectLink.connectUrl)
      assert.deepEqual(seen.at(-1)?.body, options)
    }

    const { syncConfirmedPostFastAccount } = await import('../src/lib/socialAccountBinding.ts')
    const instagramAccount = accounts.accounts.find(account => account.id === 'pf_acc_instagram')!
    const otherAccounts = db.state().accounts.filter((account: any) => account.id !== 'local-instagram')
    await assert.rejects(syncConfirmedPostFastAccount('brand', 'rotated-key', instagramAccount), { code: 'POSTFAST_WORKSPACE_CHANGED' })
    const first = await syncConfirmedPostFastAccount('brand', API_KEY, instagramAccount)
    const repeated = await syncConfirmedPostFastAccount('brand', API_KEY, instagramAccount)
    assert.equal(first.id, 'local-instagram')
    assert.equal(repeated.id, first.id)
    assert.deepEqual(db.state().accounts.filter((account: any) => account.id !== first.id), otherAccounts)

    const uploadSlots = await postfast.postfastGetSignedUploadUrls(API_KEY, [
      { filename: 'reel.mp4', mimeType: 'video/mp4', sizeBytes: 10 },
    ])
    assert.equal(uploadSlots.success, true)
    assert.equal(uploadSlots.slots[0].storageKey, 'video/reel-key')

    const upload = await postfast.postfastUploadFile(uploadSlots.slots[0].uploadUrl, Buffer.from('video'), 'video/mp4')
    assert.equal(upload.success, true)

    const requestCountBeforeInvalidPublish = seen.length
    const invalidPublish = await postfast.postfastPublish({
      apiKey: API_KEY,
      platform: 'instagram',
      caption: 'Missing media',
      scheduledAt: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
    })
    assert.equal(invalidPublish.code, 'MEDIA_VALIDATION_FAILED')
    assert.equal(seen.length, requestCountBeforeInvalidPublish)

    const duplicateVideoMedia = publishMedia.buildPostfastMediaItems({
      mediaUrls: [`${BASE_URL}/cdn/octet-video.mp4`],
      assetRefs: [
        {
          asset: {
            id: 'asset-reel-1',
            url: `${BASE_URL}/cdn/octet-video.mp4`,
            filename: 'reel.mp4',
            mimeType: 'video/mp4',
            sourceType: 'huawei_obs',
            technicalMetadata: validReelMetadata,
          },
        },
      ],
    })
    assert.equal(duplicateVideoMedia.length, 1)
    assert.equal(duplicateVideoMedia[0].url, `${BASE_URL}/cdn/octet-video.mp4`)
    assert.equal(duplicateVideoMedia[0].mimeType, 'video/mp4')
    assert.equal(duplicateVideoMedia[0].assetId, 'asset-reel-1')
    assert.equal(duplicateVideoMedia[0].filename, 'reel.mp4')
    assert.deepEqual(duplicateVideoMedia[0].metadata, validReelMetadata)

    const scheduledAt = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString()
    const validCoverMetadata = {
      kind: 'image' as const,
      mimeType: 'image/jpeg',
      sizeBytes: 500_000,
      width: 1_080,
      height: 1_350,
      format: 'jpeg',
    }

    const builtCover = publishMedia.buildPostfastCoverImage({
      id: 'asset-cover-1',
      url: 'image/cover.jpg',
      mimeType: 'image/jpeg',
      sourceType: 'postfast',
      filename: 'cover.jpg',
      technicalMetadata: validCoverMetadata,
    })
    assert.equal(builtCover?.storageKey, 'image/cover.jpg')
    assert.equal(builtCover?.assetId, 'asset-cover-1')

    const instagramCoverPublish = await postfast.postfastPublish({
      apiKey: API_KEY,
      platform: 'instagram',
      accountId: 'pf_acc_instagram',
      caption: 'Instagram custom cover',
      mediaItems: [{ storageKey: 'video/reel-key', metadata: validReelMetadata }],
      coverImage: { storageKey: 'image/cover.jpg', metadata: validCoverMetadata },
      scheduledAt,
    })
    assert.equal(instagramCoverPublish.success, true)
    assert.equal(instagramCoverPublish.postId, 'pf_post_instagram_cover_001')

    const facebookCoverPublish = await postfast.postfastPublish({
      apiKey: API_KEY,
      platform: 'facebook',
      accountId: 'pf_acc_facebook',
      caption: 'Facebook custom cover',
      mediaItems: [{ storageKey: 'video/reel-key', metadata: validReelMetadata }],
      coverImage: { storageKey: 'image/cover.jpg', metadata: validCoverMetadata },
      scheduledAt,
    })
    assert.equal(facebookCoverPublish.success, true)
    assert.equal(facebookCoverPublish.postId, 'pf_post_facebook_cover_001')

    const tiktokCoverPublish = await postfast.postfastPublish({
      apiKey: API_KEY,
      platform: 'tiktok',
      accountId: 'pf_acc_video',
      caption: 'TikTok first-frame cover',
      mediaItems: [{ storageKey: 'video/reel-key', metadata: validReelMetadata }],
      coverImage: { storageKey: 'image/cover.jpg', metadata: validCoverMetadata },
      scheduledAt,
    })
    assert.equal(tiktokCoverPublish.success, true)
    assert.equal(tiktokCoverPublish.postId, 'pf_post_tiktok_cover_001')
    assert.equal(tiktokCoverPublish.warnings?.some((warning) => warning.field === 'coverImage') ?? false, false)

    assert.deepEqual(postfast.sanitizePostFastDraftControls(undefined), {})
    for (const field of ['tiktokIsAigc', 'tiktokBrandOrganic'] as const) {
      for (const value of [true, false]) {
        assert.deepEqual(postfast.sanitizePostFastDraftControls({ [field]: value, firstComment: 'Keep me' }).controls,
          { [field]: value, firstComment: 'Keep me' })
      }
      for (const value of ['true', 1, null, {}, []]) {
        assert.match(postfast.sanitizePostFastDraftControls({ [field]: value }).error || '', /must be boolean/)
      }
      for (const platform of ['tiktok', 'instagram', 'facebook']) {
        for (const value of [true, false, undefined]) {
          for (const schedule of [scheduledAt, undefined]) {
            const result = await postfast.postfastPublish({
              apiKey: API_KEY, platform,
              accountId: platform === 'tiktok' ? 'pf_acc_video' : `pf_acc_${platform}`,
              caption: 'AIGC test', [field]: value,
              mediaItems: [{ storageKey: 'video/reel-key', metadata: validReelMetadata }],
              scheduledAt: schedule,
            })
            assert.equal(result.success, true)
            const sent = seen.filter(r => r.url === '/social-posts').at(-1)!.body
            assert.equal(sent.controls?.[field], platform === 'tiktok' && value === true ? true : undefined)
            assert.equal(sent.controls?.[field === 'tiktokIsAigc' ? 'tiktokBrandOrganic' : 'tiktokIsAigc'], undefined)
          }
        }
      }

      for (const value of ['true', 1, null, {}, []]) {
        const count = seen.filter(r => r.url === '/social-posts').length
        const result = await postfast.postfastPublish({
          apiKey: API_KEY, platform: 'tiktok', accountId: 'pf_acc_video', caption: 'Invalid control',
          [field]: value,
          mediaItems: [{ storageKey: 'video/reel-key', metadata: validReelMetadata }], scheduledAt,
        } as any)
        assert.equal(result.code, 'POSTFAST_CONTROL_INVALID')
        assert.equal(seen.filter(r => r.url === '/social-posts').length, count, 'invalid controls must not create posts')
      }
    }
    const bothDisclosures = await postfast.postfastPublish({
      apiKey: API_KEY, platform: 'tiktok', accountId: 'pf_acc_video', caption: 'AIGC test independent disclosures',
      tiktokBrandOrganic: true, tiktokIsAigc: true, firstComment: 'Preserved',
      mediaItems: [{ storageKey: 'video/reel-key', metadata: validReelMetadata }], scheduledAt,
    })
    assert.equal(bothDisclosures.success, true)
    const bothControls = seen.filter(r => r.url === '/social-posts').at(-1)!.body.controls
    assert.equal(bothControls.tiktokBrandOrganic, true)
    assert.equal(bothControls.tiktokIsAigc, true)
    assert.equal(bothControls.firstComment, 'Preserved')
    assert.equal(bothControls.tiktokBrandContent, undefined, 'own-brand disclosure must not enable paid partnership')

    const ownBrandCarousel = await postfast.postfastPublish({
      apiKey: API_KEY, platform: 'tiktok', accountId: 'pf_acc_video', caption: 'AIGC test own-brand carousel',
      tiktokBrandOrganic: true,
      mediaItems: [
        { storageKey: 'image/content.jpg', metadata: validCoverMetadata },
        { storageKey: 'image/second.jpg', metadata: validCoverMetadata },
      ], scheduledAt,
    })
    assert.equal(ownBrandCarousel.success, true)
    assert.equal(seen.filter(r => r.url === '/social-posts').at(-1)!.body.controls.tiktokBrandOrganic, true)

    for (const [platform, kind, count] of [
      ['instagram', 'video', 2], ['instagram', 'video', 10], ['instagram', 'mixed', 3],
      ['tiktok', 'image', 2], ['tiktok', 'image', 10],
    ] as const) {
      const result = await postfast.postfastPublish({
        apiKey: API_KEY, platform, accountId: platform === 'instagram' ? 'pf_acc_instagram' : 'pf_acc_video',
        caption: `Carousel test ${platform} ${kind} ${count}`, scheduledAt,
        mediaItems: Array.from({ length: count }, (_, i) => ({
          storageKey: `carousel/${kind === 'mixed' ? i === 0 ? 'image' : 'video' : kind}-${i}`,
          metadata: kind === 'image' || kind === 'mixed' && i === 0 ? validCoverMetadata : validReelMetadata,
        })),
        ...(kind !== 'image' ? { coverImage: count === 2
          ? { url: `${BASE_URL}/unused-missing-cover.jpg` }
          : { storageKey: 'image/separate-cover', metadata: { ...validCoverMetadata, sizeBytes: 9_000_000 } },
        } : {}),
      })
      assert.equal(result.success, true, JSON.stringify(result))
      assert.equal(result.postId, 'pf_carousel_test')
    }
    for (const [platform, kind, count, publishType] of [
      ['instagram', 'video', 11, undefined], ['instagram', 'video', 2, 'REEL'],
      ['instagram', 'video', 2, 'STORY'], ['tiktok', 'image', 11, undefined],
      ['tiktok', 'video', 2, undefined], ['tiktok', 'mixed', 2, undefined],
    ] as const) {
      const before = seen.length
      const result = await postfast.postfastPublish({
        apiKey: API_KEY, platform, accountId: platform === 'instagram' ? 'pf_acc_instagram' : 'pf_acc_video',
        caption: 'Invalid carousel', scheduledAt, instagramPublishType: publishType,
        mediaItems: Array.from({ length: count }, (_, i) => ({ storageKey: `invalid/${i}`,
          metadata: kind === 'image' || kind === 'mixed' && i === 0 ? validCoverMetadata : validReelMetadata,
        })),
      })
      assert.equal(result.success, false)
      assert.equal(result.code, 'MEDIA_VALIDATION_FAILED')
      assert.equal(seen.length, before, 'invalid compositions must not look up accounts, upload or create posts')
    }

    for (const future of [undefined, scheduledAt]) {
      const before = seen.filter(r => r.url === '/social-posts').length
      const result = await postfast.postfastPublish({
        apiKey: API_KEY, platform: 'instagram', accountId: 'pf_acc_instagram',
        caption: 'Carousel test instagram video 10',
        scheduledAt: future,
        mediaMode: 'SHORT_VIDEO_CAROUSEL', instagramPublishType: 'TIMELINE',
        coverImage: { url: `${BASE_URL}/unused-missing-cover.jpg` },
        mediaItems: Array.from({ length: 10 }, (_, index) => ({
          storageKey: `carousel/video-${index}`,
          metadata: { ...validReelMetadata, durationSeconds: index === 9 ? 5.25 : 4 },
        })),
      })
      assert.equal(result.success, true, JSON.stringify(result))
      assert.equal(seen.filter(r => r.url === '/social-posts').length, before + 1)
      assert(result.warnings?.some(issue => issue.field === 'durationSeconds' && issue.limit === '3–5 seconds'))
    }
    for (const [platform, kinds] of [
      ['instagram', ['video']], ['instagram', Array(11).fill('video')],
      ['instagram', ['video', 'image']], ['tiktok', ['video', 'video']],
    ] as const) {
      const before = seen.length
      const result = await postfast.postfastPublish({
        apiKey: API_KEY, platform, accountId: 'pf_acc_instagram',
        caption: 'Invalid short video carousel', scheduledAt,
        mediaMode: 'SHORT_VIDEO_CAROUSEL', instagramPublishType: 'TIMELINE',
        coverImage: { url: `${BASE_URL}/unused-missing-cover.jpg` },
        mediaItems: kinds.map((kind, index) => ({
          storageKey: `invalid-short/${index}`, metadata: kind === 'video' ? validReelMetadata : validCoverMetadata,
        })),
      })
      assert.equal(result.code, 'MEDIA_VALIDATION_FAILED')
      assert.equal(seen.length, before)
    }

    const imageCoverPublish = await postfast.postfastPublish({
      apiKey: API_KEY,
      platform: 'instagram',
      accountId: 'pf_acc_instagram',
      caption: 'Image cover first',
      mediaItems: [{ storageKey: 'image/content.jpg', metadata: validCoverMetadata }],
      coverImage: { storageKey: 'image/cover.jpg', metadata: validCoverMetadata },
      scheduledAt,
    })
    assert.equal(imageCoverPublish.success, true)
    assert.equal(imageCoverPublish.postId, 'pf_post_image_cover_001')

    const storyPublish = await postfast.postfastPublish({
      apiKey: API_KEY,
      platform: 'instagram',
      accountId: 'pf_acc_instagram',
      instagramPublishType: 'STORY',
      caption: 'Instagram Story',
      mediaItems: [{ storageKey: 'image/content.jpg', metadata: validCoverMetadata }],
      scheduledAt,
    })
    assert.equal(storyPublish.success, true)
    assert.equal(storyPublish.postId, 'pf_post_story_001')

    const instagramControlsPublish = await postfast.postfastPublish({
      apiKey: API_KEY,
      platform: 'instagram',
      accountId: 'pf_acc_instagram',
      instagramPublishType: 'REEL',
      caption: 'Instagram advanced controls',
      mediaItems: [{ storageKey: 'video/reel-key', metadata: validReelMetadata }],
      firstComment: 'Pinned detail',
      instagramLocationId: 'place_1',
      instagramLocationDisplayName: 'Marina Bay',
      instagramIsAiGenerated: true,
      instagramPostToGrid: true,
      instagramTrialReelStrategy: 'SS_PERFORMANCE',
      tiktokMusicSoundId: 'must-not-send',
      scheduledAt,
    })
    assert.equal(instagramControlsPublish.postId, 'pf_post_instagram_controls_001')

    const defaultTrialReelPublish = await postfast.postfastPublish({
      apiKey: API_KEY,
      platform: 'instagram',
      accountId: 'pf_acc_instagram',
      caption: 'Instagram default trial reel',
      mediaItems: [{ storageKey: 'video/reel-key', metadata: validReelMetadata }],
      instagramTrialReelStrategy: 'SS_PERFORMANCE',
      scheduledAt,
    })
    assert.equal(defaultTrialReelPublish.success, true)
    assert.equal(defaultTrialReelPublish.postId, 'pf_post_instagram_default_trial_001')

    const tiktokMusicConflict = await postfast.postfastPublish({
      apiKey: API_KEY,
      platform: 'tiktok',
      accountId: 'pf_acc_video',
      caption: 'TikTok music conflict',
      mediaItems: [{ storageKey: 'video/reel-key', metadata: validReelMetadata }],
      tiktokMusicSoundId: 'sound_1',
      tiktokAutoAddMusic: true,
      scheduledAt,
    })
    assert.equal(tiktokMusicConflict.code, 'TIKTOK_MUSIC_CONFLICT')

    const invalidReelPublish = await postfast.postfastPublish({
      apiKey: API_KEY,
      platform: 'instagram',
      accountId: 'pf_acc_instagram',
      instagramPublishType: 'REEL',
      caption: 'Invalid image Reel',
      mediaItems: [{ storageKey: 'image/content.jpg', metadata: validCoverMetadata }],
      scheduledAt,
    })
    assert.equal(invalidReelPublish.success, false)
    assert.equal(invalidReelPublish.code, 'MEDIA_VALIDATION_FAILED')

    const publish = await postfast.postfastPublish({
      apiKey: API_KEY,
      platform: 'instagram',
      accountId: 'pf_acc_instagram',
      caption: 'Lunch special',
      mediaItems: [{ storageKey: 'video/reel-key', metadata: validReelMetadata }],
      hashtags: ['amc', 'food'],
      scheduledAt,
    })
    assert.equal(publish.success, true)
    assert.equal(publish.postId, 'pf_post_scheduled_001')
    assert.equal(publish.scheduledAt, scheduledAt)

    const missingProviderId = await postfast.postfastPublish({
      apiKey: API_KEY,
      platform: 'instagram',
      accountId: 'pf_acc_missing',
      caption: 'Missing provider ID',
      mediaItems: [{ storageKey: 'video/reel-key', metadata: validReelMetadata }],
      scheduledAt,
    })
    assert.equal(missingProviderId.success, false)
    assert.equal(missingProviderId.code, 'ACCOUNT_UNBOUND')

    const relaxedVideoPublish = await postfast.postfastPublish({
      apiKey: API_KEY,
      platform: 'instagram',
      accountId: 'pf_acc_instagram',
      caption: 'Relaxed video warning',
      mediaItems: [{
        storageKey: 'video/reel-key',
        metadata: {
          ...validReelMetadata,
          width: 3_840,
          height: 2_160,
          videoCodec: 'av1',
          audioCodec: 'opus',
          frameRate: 120,
          durationSeconds: 1_200,
          videoBitrate: 40_000_000,
          audioSampleRate: 96_000,
        },
      }],
      scheduledAt,
    })
    assert.equal(relaxedVideoPublish.success, true)
    assert.equal(relaxedVideoPublish.postId, 'pf_post_warning_video_001')
    assert.ok((relaxedVideoPublish.warnings?.length ?? 0) >= 6)
    assert.ok(relaxedVideoPublish.warnings?.every((warning) => warning.severity === 'warning'))

    const relaxedImagePublish = await postfast.postfastPublish({
      apiKey: API_KEY,
      platform: 'instagram',
      accountId: 'pf_acc_instagram',
      caption: 'Relaxed image warning',
      mediaItems: [{
        storageKey: 'image/oversized-photo.jpg',
        filename: '2024-07-27 114533.jpg',
        metadata: {
          kind: 'image',
          mimeType: 'image/jpeg',
          sizeBytes: 23_191_745,
          width: 5_464,
          height: 8_192,
          format: 'jpeg',
        },
      }],
      scheduledAt,
    })
    assert.equal(relaxedImagePublish.success, true)
    assert.equal(relaxedImagePublish.postId, 'pf_post_warning_image_001')
    assert.ok((relaxedImagePublish.warnings?.length ?? 0) >= 3)
    assert.ok(relaxedImagePublish.warnings?.every((warning) => warning.severity === 'warning'))

    const opaqueVideoPublish = await postfast.postfastPublish({
      apiKey: API_KEY,
      platform: 'instagram',
      accountId: 'pf_acc_instagram',
      caption: 'Opaque video key',
      mediaItems: [{
        storageKey: 'opaque-storage-key',
        mimeType: 'video/mp4',
        metadata: validReelMetadata,
      }],
      scheduledAt,
    })
    assert.equal(opaqueVideoPublish.success, true)
    assert.equal(opaqueVideoPublish.postId, 'pf_post_opaque_video_001')

    const octetVideoPublish = await postfast.postfastPublish({
      apiKey: API_KEY,
      platform: 'instagram',
      accountId: 'pf_acc_instagram',
      caption: 'Octet stream video URL',
      mediaUrls: [`${BASE_URL}/cdn/octet-video.mp4`],
      scheduledAt,
    })
    assert.equal(octetVideoPublish.success, false)
    assert.ok(octetVideoPublish.error)

    const googlePublish = await postfast.postfastPublish({
      apiKey: API_KEY,
      platform: 'google_business',
      caption: 'Google map update',
      gbpLocationId: 'gbp_location_001',
      scheduledAt,
    })
    assert.equal(googlePublish.success, true)
    assert.equal(googlePublish.postId, 'pf_post_google_001')

    const beforeUnboundPublish = seen.filter(r => r.method === 'POST' && r.url === '/social-posts').length
    db.state().accounts.find((a: any) => a.id === 'local-google').unboundAt = new Date()
    const unboundPublish = await postfast.postfastPublish({ apiKey: API_KEY, platform: 'google', accountId: 'pf_acc_google', caption: 'Must not publish', gbpLocationId: 'gbp_location_001' })
    assert.equal(unboundPublish.code, 'ACCOUNT_UNBOUND')
    const invalidSelection = await postfast.postfastPublish({ apiKey: API_KEY, platform: 'google', accountId: 'missing-account', caption: 'Must not fall back', gbpLocationId: 'gbp_location_001' })
    assert.equal(invalidSelection.success, false)
    assert.equal(seen.filter(r => r.method === 'POST' && r.url === '/social-posts').length, beforeUnboundPublish)
    db.state().accounts.find((a: any) => a.id === 'local-google').unboundAt = null

    const missingGoogleLocation = await postfast.postfastPublish({
      apiKey: API_KEY,
      platform: 'google_business',
      caption: 'Missing Google location',
      scheduledAt,
    })
    assert.equal(missingGoogleLocation.success, false)
    assert.equal(missingGoogleLocation.code, 'GOOGLE_LOCATION_REQUIRED')

    const staleGoogleLocation = await postfast.postfastPublish({
      apiKey: API_KEY,
      platform: 'google_business',
      caption: 'Stale Google location',
      gbpLocationId: 'gbp_location_stale',
      scheduledAt,
    })
    assert.equal(staleGoogleLocation.success, false)
    assert.equal(staleGoogleLocation.code, 'GOOGLE_LOCATION_NOT_FOUND')

    const list = await postfast.postfastListPosts(API_KEY, { status: 'scheduled', platform: 'instagram', limit: 10, page: 0 })
    assert.equal(list.success, true)
    assert.equal(list.posts.length, 1)
    assert.equal(list.posts[0].platformId, 'instagram')
    assert.equal(list.posts[0].socialMediaId, 'pf_acc_instagram')
    assert.equal(list.hasNextPage, false)

    const deleted = await postfast.postfastDeletePost(API_KEY, 'pf_post_scheduled_001')
    assert.equal(deleted.success, true)

    const past = await postfast.postfastPublish({
      apiKey: API_KEY,
      platform: 'instagram',
      caption: 'Too late',
      scheduledAt: new Date(Date.now() - 60_000).toISOString(),
    })
    assert.equal(past.success, false)
    assert.match(past.error || '', /排期时间/)

    assert.ok(seen.some((r) => r.method === 'GET' && r.url.startsWith('/social-media/my-social-accounts')))
    assert.ok(seen.some((r) => r.method === 'GET' && r.url === '/social-media/pf_acc_google/gbp-locations'))
    assert.ok(seen.some((r) => r.method === 'POST' && r.url === '/social-media/connect-link'))
    assert.ok(seen.some((r) => r.method === 'POST' && r.url === '/file/get-signed-upload-urls'))
    assert.ok(seen.some((r) => r.method === 'PUT' && r.url === '/upload/video-key'))
    assert.ok(seen.some((r) => r.method === 'POST' && r.url === '/social-posts'))
    assert.ok(seen.some((r) => r.method === 'GET' && r.url.startsWith('/social-posts?')))
    assert.ok(seen.some((r) => r.method === 'DELETE' && r.url === '/social-posts/pf_post_scheduled_001'))

    console.log('PostFast integration wrapper tests passed.')
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
