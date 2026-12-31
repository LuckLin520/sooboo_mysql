#!/usr/bin/env node
/**
 * 一键发布脚本（Tauri 版）：同步版本号 → tauri build → 建 GitHub Release（正式）
 * → 上传安装包 / 签名 / latest.json → 清理历史版本
 *
 * 用法：
 *   npm run release                     用当前版本构建并发布
 *   npm run release -- 1.3.1            自动改版本号（package.json / tauri.conf.json / Cargo.toml）
 *   npm run release -- --upload-only    跳过 bump 与构建，只重传 release/<version>/ 里的产物
 *   npm run release -- --clean-only     只清理历史 Release 与 tag
 *   npm run release -- --keep-old       本次保留历史版本
 *   npm run release -- --dry-run        只校验产物，不建 Release、不上传
 *
 * 前置：
 *   - 环境变量 GH_TOKEN（repo 权限）
 *   - 更新签名私钥：默认 ~/.tauri/sooboo.key，可用 TAURI_SIGNING_PRIVATE_KEY 覆盖；
 *     对应公钥已写入 src-tauri/tauri.conf.json 的 plugins.updater.pubkey
 *
 * 与 Electron 版的差异：
 *   - 更新元数据是 latest.json（含签名），而不是 latest.yml + blockmap
 *   - 上传顺序 exe → sig → latest.json，保证客户端不会读到半套产物
 *   - 构建产物从 src-tauri/target/release/bundle/nsis 复制到 release/<version>/ 留存
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawn } = require('node:child_process')

const ROOT = path.join(__dirname, '..')
const PKG_PATH = path.join(ROOT, 'package.json')
const TAURI_CONF_PATH = path.join(ROOT, 'src-tauri', 'tauri.conf.json')
const CARGO_PATH = path.join(ROOT, 'src-tauri', 'Cargo.toml')
const REPO = 'LuckLin520/sooboo_mysql'
const PRODUCT = 'SooBoo Mysql'

const argv = process.argv.slice(2)
const bumpArg = argv.find(a => /^v?\d+\.\d+\.\d+/.test(a))
const uploadOnly = argv.includes('--upload-only')
const cleanOnly = argv.includes('--clean-only')
const keepOld = argv.includes('--keep-old')
const dryRun = argv.includes('--dry-run')

const pkg = JSON.parse(fs.readFileSync(PKG_PATH, 'utf8'))

// ---- 1. 版本号 + 更新日期 ----
const today = new Date().toISOString().slice(0, 10)
const newVersion = bumpArg ? bumpArg.replace(/^v/, '') : null
if (newVersion) pkg.version = newVersion
const dateChanged = pkg.releaseDate !== today
if (dateChanged) pkg.releaseDate = today

const version = pkg.version
if (!version || version === '0.0.0') {
  console.error(`✗ package.json version 为 "${version}"，请先改为真实版本号`)
  console.error(`  用法：npm run release -- 1.2.0  或  手动改版本后 npm run release`)
  process.exit(1)
}

if (!uploadOnly && (newVersion || dateChanged)) {
  fs.writeFileSync(PKG_PATH, JSON.stringify(pkg, null, 2) + '\n')

  const tauriConf = JSON.parse(fs.readFileSync(TAURI_CONF_PATH, 'utf8'))
  if (tauriConf.version !== version) {
    tauriConf.version = version
    fs.writeFileSync(TAURI_CONF_PATH, JSON.stringify(tauriConf, null, 2) + '\n')
    console.log(`📝 src-tauri/tauri.conf.json version → ${version}`)
  }

  // Cargo.toml 首个 version = 即 [package] 版本
  const cargo = fs.readFileSync(CARGO_PATH, 'utf8')
  const nextCargo = cargo.replace(/^version = "[^"]+"/m, `version = "${version}"`)
  if (nextCargo !== cargo) {
    fs.writeFileSync(CARGO_PATH, nextCargo)
    console.log(`📝 src-tauri/Cargo.toml version → ${version}`)
  }

  if (newVersion) console.log(`📝 package.json version → ${newVersion}（记得 commit）`)
  if (dateChanged) console.log(`📝 releaseDate → ${today}`)
  console.log()
}

// ---- 2. 前置校验 ----
if (!process.env.GH_TOKEN && !dryRun && !cleanOnly) {
  console.error('✗ 未检测到环境变量 GH_TOKEN（需 repo 权限）')
  process.exit(1)
}

const signingKey = process.env.TAURI_SIGNING_PRIVATE_KEY
  || path.join(os.homedir(), '.tauri', 'sooboo.key')
if (!uploadOnly && !cleanOnly && !process.env.TAURI_SIGNING_PRIVATE_KEY && !fs.existsSync(signingKey)) {
  console.error(`✗ 未找到更新签名私钥 ${signingKey}`)
  console.error('  生成：npx tauri signer generate -w ~/.tauri/sooboo.key')
  process.exit(1)
}

const gh = async (p, init = {}) => {
  const { headers, ...rest } = init
  const res = await fetch(`https://api.github.com/repos/${REPO}${p}`, {
    ...rest,
    headers: {
      Authorization: `Bearer ${process.env.GH_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'sooboo-release-script',
      ...headers,
    },
  })
  const body = res.status === 204 ? {} : await res.json().catch(() => ({}))
  return { status: res.status, ok: res.ok, body }
}

// ---- 3. 产物收集 ----
const outDir = path.join(ROOT, 'release', version)
const nsisDir = path.join(ROOT, 'src-tauri', 'target', 'release', 'bundle', 'nsis')

function buildLatestJson(platforms) {
  return {
    version,
    pub_date: new Date().toISOString(),
    platforms,
  }
}

/** 在目录中按当前版本号定位安装包（避免误选目录里残留的旧版本产物） */
function findVersionExe(dir) {
  const names = fs.readdirSync(dir)
  const exeName = names.find(
    name => name.endsWith('-setup.exe') && name.includes(`_${version}_`)
  )
  if (!exeName) {
    const candidates = names.filter(name => name.endsWith('-setup.exe'))
    throw new Error(
      `${dir} 下找不到 v${version} 的安装包` +
        (candidates.length ? `（现有：${candidates.join(', ')}）` : '')
    )
  }
  const sigPath = path.join(dir, `${exeName}.sig`)
  if (!fs.existsSync(sigPath)) {
    throw new Error(`未找到更新签名 ${sigPath}（构建时是否设置了签名私钥？）`)
  }
  return { exeName, sigPath }
}

/** 在目录中查找 macOS 产物：每个架构需 dmg + .app.tar.gz + .sig 齐全才算有效。
 *  命名约定（与 tauri 产物 + 暂存时重命名一致）：
 *    SooBoo Mysql_<版本>_x64.dmg / _aarch64.dmg
 *    SooBoo Mysql_<版本>_x64.app.tar.gz(.sig) / _aarch64.app.tar.gz(.sig) */
function findMacArtifacts(dir) {
  if (!fs.existsSync(dir)) return []
  const names = fs.readdirSync(dir)
  const result = []
  for (const [arch, platform] of [['x64', 'darwin-x86_64'], ['aarch64', 'darwin-aarch64']]) {
    const dmg = names.find(n => n.endsWith('.dmg') && n.includes(`_${version}_${arch}.`))
    const tarGz = names.find(n => n.endsWith(`_${version}_${arch}.app.tar.gz`))
    const sig = tarGz && names.includes(`${tarGz}.sig`) ? `${tarGz}.sig` : null
    if (dmg && tarGz && sig) {
      result.push({ arch, platform, dmg, tarGz, sig })
    } else if (dmg || tarGz) {
      console.warn(`⚠️ macOS ${arch} 产物不完整（需要 dmg + .app.tar.gz + .sig 三件），跳过该平台`)
    }
  }
  return result
}

/** 从构建目录收集当前版本的安装包与签名，复制到 release/<version>/ */
function stageArtifacts() {
  if (!fs.existsSync(nsisDir)) {
    throw new Error(`未找到产物目录 ${nsisDir}，请先构建`)
  }
  const { exeName, sigPath } = findVersionExe(nsisDir)

  // 清空暂存目录，避免上一次（或旧版本）的残留文件混入
  fs.rmSync(outDir, { recursive: true, force: true })
  fs.mkdirSync(outDir, { recursive: true })
  fs.copyFileSync(path.join(nsisDir, exeName), path.join(outDir, exeName))
  fs.copyFileSync(sigPath, path.join(outDir, `${exeName}.sig`))

  return [
    { file: path.join(outDir, exeName), name: exeName },
    { file: path.join(outDir, `${exeName}.sig`), name: `${exeName}.sig` },
  ]
}

/** --upload-only：使用 release/<version>/ 里留存的当前版本产物 */
function collectStagedArtifacts() {
  if (!fs.existsSync(outDir)) {
    throw new Error(`未找到产物目录 ${outDir}，无法 --upload-only`)
  }
  const { exeName, sigPath } = findVersionExe(outDir)
  return [
    { file: path.join(outDir, exeName), name: exeName },
    { file: sigPath, name: `${exeName}.sig` },
  ]
}

function buildReleaseBody(v, exeName, macArtifacts) {
  const lines = [
    `${PRODUCT} v${v}`,
    '',
    '更新说明',
    '详见提交记录',
    '',
    '安装',
    `下载下方 ${exeName}，双击安装（按用户安装，无需管理员）`,
  ]
  for (const mac of macArtifacts || []) {
    const label = mac.arch === 'x64' ? 'Intel 芯片' : 'Apple Silicon（M 系列）'
    lines.push(`macOS ${label}：下载 ${mac.dmg}`)
  }
  lines.push(
    '',
    '注意',
    '这是 Tauri 版本。旧 Electron 版本无法自动升级到本版本，请手动下载安装一次；',
    '从本版本开始恢复自动更新。',
    '',
  )
  return lines.join('\n')
}

/** 建或复用 Release，并确保它是正式状态 */
async function resolveRelease(exeName, macArtifacts = []) {
  const tag = `v${version}`
  const list = await gh('/releases?per_page=100')
  if (!list.ok) throw new Error(`查询 Release 列表失败: HTTP ${list.status}`)
  const matched = (list.body || []).find(r => r.tag_name === tag)
  if (matched) {
    const patch = await gh(`/releases/${matched.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: `${PRODUCT} ${tag}`, body: buildReleaseBody(version, exeName, macArtifacts), draft: false }),
    })
    if (!patch.ok) throw new Error(`更新 Release 失败: HTTP ${patch.status} ${JSON.stringify(patch.body)}`)
    console.log(matched.draft ? `ℹ️ 已把遗留草稿 ${tag} 转为正式 Release` : `ℹ️ Release ${tag} 已存在，复用并覆盖同名资产`)
    return patch.body
  }
  const created = await gh('/releases', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      tag_name: tag,
      name: `${PRODUCT} ${tag}`,
      body: buildReleaseBody(version, exeName, macArtifacts),
      draft: false,
      prerelease: false,
    }),
  })
  if (!created.ok) throw new Error(`创建 Release 失败: HTTP ${created.status} ${JSON.stringify(created.body)}`)
  console.log(`ℹ️ 已创建正式 Release ${tag}`)
  return created.body
}

/** 异步执行并收集输出 */
function run(cmd, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], ...options })
    let out = ''
    let err = ''
    child.stdout?.on('data', d => { out += d })
    child.stderr?.on('data', d => { err += d })
    child.on('error', reject)
    child.on('close', code => resolve({ code, out, err }))
  })
}

async function uploadAsset(uploadUrl, file, name) {
  const { code, out, err } = await run('curl.exe', [
    '-sS', '-X', 'POST',
    '-H', `Authorization: Bearer ${process.env.GH_TOKEN}`,
    '-H', 'Content-Type: application/octet-stream',
    '--data-binary', `@${file}`,
    `${uploadUrl}?name=${encodeURIComponent(name)}`,
  ])
  if (code !== 0) throw new Error(`上传 ${name} 失败（curl 退出码 ${code}）：${err.trim().slice(0, 300)}`)
  const parsed = JSON.parse(out)
  if (!parsed.browser_download_url) throw new Error(`上传 ${name} 失败: ${String(out).slice(0, 300)}`)
  return parsed
}

/** 清空 Release 上的全部资产。
 *  GitHub 会把上传名里的空格归一化成点（如 SooBoo.Mysql_1.4.2_x64-setup.exe），
 *  按名字匹配容易漏删，重传前统一清空最可靠。 */
async function clearReleaseAssets(release) {
  const existing = await gh(`/releases/${release.id}/assets?per_page=100`)
  if (!existing.ok) throw new Error(`查询已有资产失败: HTTP ${existing.status}`)
  for (const asset of existing.body || []) {
    const del = await gh(`/releases/assets/${asset.id}`, { method: 'DELETE' })
    if (!del.ok && del.status !== 204) {
      throw new Error(`删除旧资产 ${asset.name} 失败: HTTP ${del.status}`)
    }
    console.log(`   已删除旧资产 ${asset.name}`)
  }
}

/** 上传资产并返回 name → 上传响应（含 GitHub 实际 browser_download_url） */
async function uploadAssets(release, artifacts) {
  const uploadUrl = String(release.upload_url).split('{')[0].split('?')[0]
  const uploaded = new Map()
  for (const asset of artifacts) {
    const mb = (fs.statSync(asset.file).size / 1048576).toFixed(1)
    console.log(`   上传 ${asset.name}（${mb} MB）...`)
    const result = await uploadAsset(uploadUrl, asset.file, asset.name)
    console.log(`   ✓ ${result.browser_download_url}`)
    uploaded.set(asset.name, result)
  }
  return uploaded
}

/** 清理当前版本之外的历史 Release 与版本号 tag */
async function cleanupOldReleases() {
  const keepTag = `v${version}`
  const releases = await gh('/releases?per_page=100')
  if (!releases.ok) throw new Error(`查询 Release 列表失败: HTTP ${releases.status}`)
  const staleReleases = (releases.body || []).filter(r => r.tag_name !== keepTag)
  const refs = await gh('/git/matching-refs/tags/')
  const staleTags = (refs.ok ? refs.body || [] : [])
    .map(r => String(r.ref).replace('refs/tags/', ''))
    .filter(name => /^v?\d+\.\d+\.\d+/.test(name) && name !== keepTag)

  if (staleReleases.length === 0 && staleTags.length === 0) {
    console.log(`🧹 历史版本已是干净状态（只保留 ${keepTag}）`)
    return
  }
  console.log(`🧹 清理 ${keepTag} 之外的历史版本${dryRun ? '（dry-run，仅列出不删除）' : ''}`)
  for (const r of staleReleases) {
    console.log(`   删除 Release ${r.tag_name}（id=${r.id}，${(r.assets || []).length} 个资产）`)
    if (dryRun) continue
    const del = await gh(`/releases/${r.id}`, { method: 'DELETE' })
    if (!del.ok) throw new Error(`删除 Release ${r.tag_name} 失败: HTTP ${del.status}`)
  }
  for (const tag of staleTags) {
    console.log(`   删除 tag ${tag}`)
    if (dryRun) continue
    const del = await gh(`/git/refs/tags/${tag}`, { method: 'DELETE' })
    if (!del.ok && del.status !== 404) throw new Error(`删除 tag ${tag} 失败: HTTP ${del.status}`)
  }
}

// ---- 4. 构建 + 上传 ----
;(async () => {
  try {
    if (cleanOnly) {
      await cleanupOldReleases()
      return
    }

    if (!uploadOnly) {
      console.log('🔨 npm run build（tauri build）...\n')
      const build = await run('npm', ['run', 'build'], {
        stdio: 'inherit',
        cwd: ROOT,
        shell: true,
        env: {
          ...process.env,
          TAURI_SIGNING_PRIVATE_KEY: signingKey,
          TAURI_SIGNING_PRIVATE_KEY_PASSWORD: process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ?? '',
        },
      })
      if (build.code !== 0) {
        console.error('\n✗ 构建失败，未创建 Release')
        process.exit(build.code ?? 1)
      }
      console.log()
    }

    const artifacts = uploadOnly ? collectStagedArtifacts() : stageArtifacts()
    const exeArtifact = artifacts.find(asset => asset.name.endsWith('-setup.exe'))
    const sigArtifact = artifacts.find(asset => asset.name.endsWith('.sig'))
    if (!exeArtifact || !sigArtifact) {
      throw new Error('产物不完整：需要安装包与 .sig')
    }
    const exeName = exeArtifact.name

    // macOS 产物（可选）：从 release/<version>/ 收集，按架构要求三件齐全
    const macArtifacts = findMacArtifacts(outDir)
    for (const mac of macArtifacts) {
      artifacts.push(
        { file: path.join(outDir, mac.dmg), name: mac.dmg },
        { file: path.join(outDir, mac.tarGz), name: mac.tarGz },
        { file: path.join(outDir, mac.sig), name: mac.sig },
      )
    }

    const signature = fs.readFileSync(sigArtifact.file, 'utf8').trim()
    if (!signature) {
      throw new Error(`${sigArtifact.file} 内容为空`)
    }

    console.log(`📦 发布 v${version} → GitHub ${REPO}`)
    for (const asset of artifacts) {
      console.log(`   ${asset.name}   ${(fs.statSync(asset.file).size / 1048576).toFixed(1)} MB`)
    }
    if (dryRun) {
      console.log('\n(dry-run) 校验通过，未创建 Release、未上传')
      console.log('（latest.json 会在真实上传后按 GitHub 返回的实际 URL 生成）\n')
      return
    }

    const release = await resolveRelease(exeName, macArtifacts)
    await clearReleaseAssets(release)

    // 先传安装包与签名，拿到 GitHub 实际下载 URL 再生成 latest.json：
    // GitHub 会把资产名中的空格归一化成点，预先拼 URL 会 404。
    const uploaded = await uploadAssets(release, artifacts)
    const exeUrl = uploaded.get(exeArtifact.name)?.browser_download_url
    if (!exeUrl) {
      throw new Error('上传安装包后未取到 browser_download_url')
    }

    const platforms = {
      'windows-x86_64': {
        signature,
        url: exeUrl,
      },
    }
    for (const mac of macArtifacts) {
      const url = uploaded.get(mac.tarGz)?.browser_download_url
      if (!url) {
        throw new Error(`上传 macOS ${mac.arch} 更新产物后未取到 browser_download_url`)
      }
      platforms[mac.platform] = {
        signature: fs.readFileSync(path.join(outDir, mac.sig), 'utf8').trim(),
        url,
      }
    }

    const latestPath = path.join(outDir, 'latest.json')
    fs.writeFileSync(
      latestPath,
      JSON.stringify(buildLatestJson(platforms), null, 2) + '\n'
    )
    // latest.json 最后上传：客户端在此之前读不到新版本信息，不会拿到半套产物
    await uploadAssets(release, [{ file: latestPath, name: 'latest.json' }])

    console.log(`\n✅ 发布完成：https://github.com/${REPO}/releases/tag/v${version}`)
    if (!keepOld) {
      console.log()
      await cleanupOldReleases().catch(error => {
        console.warn(`⚠️ 历史版本清理失败（发布本身已成功）：${error.message}`)
      })
    }
    console.log()
  } catch (error) {
    console.error(`\n✗ ${error.message}`)
    if (!cleanOnly) {
      console.error('  Release 已建但资产不全时，可只重传：npm run release -- --upload-only')
    }
    process.exit(1)
  }
})()