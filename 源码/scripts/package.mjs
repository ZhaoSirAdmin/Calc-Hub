// 成品归集：一次构建，成品全落 <项目根>/输出/
// 用法（在 源码/ 里跑）：
//   node scripts/package.mjs              默认：只出便携文件夹版
//   node scripts/package.mjs --keep-deps  保留 target/node_modules（平时迭代）
//   node scripts/package.mjs --no-build   用现有 release exe 重新组装（不重新编译）
//   node scripts/package.mjs --single     便携单文件版（数据走 %APPDATA%）
//   node scripts/package.mjs --setup      额外产 NSIS 安装版
import { execSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, copyFileSync, cpSync, writeFileSync, rmSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..') // = 源码/
const projectRoot = resolve(root, '..')                          // = 项目根
const out = join(projectRoot, '输出')
const conf = JSON.parse(readFileSync(join(root, 'src-tauri/tauri.conf.json'), 'utf8'))
const name = conf.productName
const version = conf.version

const singleFile = process.argv.includes('--single')
const withSetup = process.argv.includes('--setup')
const keepDeps = process.argv.includes('--keep-deps')
const noBuild = process.argv.includes('--no-build')

const SUBS = ['settings', 'db', 'backup', 'export', 'asset', 'log', 'resource', 'bin']

// 递归复制目录：逐个 copyFileSync + mkdirSync。
// （不用 fs.cpSync：在本机沙箱里对已存在文件做 cpSync 会让 node 段错误）
function copyTree(from, to) {
  mkdirSync(to, { recursive: true })
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const src = join(from, entry.name)
    const dst = join(to, entry.name)
    if (entry.isDirectory()) copyTree(src, dst)
    else copyFileSync(src, dst)
  }
}

// 构建环境：cargo home 可以放在项目之外（由环境变量 CARGO_HOME 指定，
// 常见于自定义工具链目录）。编译缓存同样放工具链目录，不占项目体积；
// 找不到自定义工具链时退回默认的 src-tauri/target。
const cargoHome = process.env.CARGO_HOME || join(process.env.USERPROFILE || '', '.cargo')
const toolBase =
  cargoHome && existsSync(join(cargoHome, 'bin', 'cargo-tauri.exe')) ? cargoHome : ''
const targetDir = toolBase ? join(toolBase, 'target', 'smart-calculator') : join(root, 'src-tauri/target')
const env = { ...process.env }
if (toolBase) {
  env.CARGO_HOME = toolBase
  env.CARGO_TARGET_DIR = targetDir
  env.PATH = join(toolBase, 'bin') + ';' + (env.PATH || '')
}

function readCrateName() {
  const toml = readFileSync(join(root, 'src-tauri/Cargo.toml'), 'utf8')
  const pkg = toml.split(/^\[/m).find((s) => s.startsWith('package]')) || ''
  return /name\s*=\s*"([^"]+)"/.exec(pkg)?.[1]
}

function findExe() {
  const binDir = join(targetDir, 'release')
  const candidates = [conf.mainBinaryName, name, readCrateName()].filter(Boolean)
  for (const c of candidates) {
    const p = join(binDir, `${c}.exe`)
    if (existsSync(p)) return p
  }
  throw new Error(`没找到 release exe，先跑 cargo tauri build --no-bundle：${binDir}`)
}

function check() {
  // _dev 是临时调试 / 截图目录，不属于交付内容，允许它存在但不打进成品
  const ignored = ['_dev']
  const rootEntries = readdirSync(projectRoot).filter((n) => !n.startsWith('.') && !ignored.includes(n))
  if (ignored.some((n) => existsSync(join(projectRoot, n)))) {
    console.log(`忽略临时目录：${ignored.filter((n) => existsSync(join(projectRoot, n))).join(' / ')}`)
  }
  const expectedRoot = ['源码', '输出']
  if (JSON.stringify(rootEntries.sort()) !== JSON.stringify(expectedRoot.sort())) {
    throw new Error(`项目根只应有「源码 / 输出」，实际：${rootEntries.join(' / ')}`)
  }

  const outEntries = readdirSync(out).sort()
  const expectedOut = withSetup ? [name, ...readdirSync(out).filter((n) => n.endsWith('-setup.exe'))] : [name]
  if (JSON.stringify(outEntries) !== JSON.stringify(expectedOut.sort())) {
    throw new Error(`输出/ 内容不对：${outEntries.join(' / ')}`)
  }

  const appDir = join(out, name)
  const appEntries = readdirSync(appDir).sort()
  const expectedApp = singleFile ? [`${name}.exe`, '使用说明.txt'] : [`${name}.exe`, 'data']
  if (JSON.stringify(appEntries) !== JSON.stringify(expectedApp.sort())) {
    throw new Error(`${name}/ 根目录不对：${appEntries.join(' / ')}`)
  }

  if (!singleFile) {
    const dataEntries = readdirSync(join(appDir, 'data')).sort()
    const expectedData = [...SUBS, '.portable', '使用说明.txt'].sort()
    if (JSON.stringify(dataEntries) !== JSON.stringify(expectedData)) {
      throw new Error(`data/ 内容不对：${dataEntries.join(' / ')}`)
    }
  }
  console.log('自检通过：项目根、输出结构、data 八类目录都符合规范')
}

if (!noBuild) {
  const cmd = withSetup ? 'cargo tauri build' : 'cargo tauri build --no-bundle'
  console.log(`构建：${cmd}`)
  execSync(cmd, { cwd: root, stdio: 'inherit', env })
}

const exe = findExe()

// 成品目录：默认保留 data（设置 / 备份 / 输入草稿 / 导出），相当于「只换 exe」；
// 只有 --single（单文件版，数据在 %APPDATA%）才整体重建。
// 别再整体删 输出/：用户的数据就住在 输出/<name>/data 里。
const appDir = join(out, name)
if (singleFile) {
  rmSync(out, { recursive: true, force: true })
  mkdirSync(out, { recursive: true })
} else {
  mkdirSync(out, { recursive: true })
  // 清掉上一次留下的其它产物（例如旧 setup.exe），<name> 目录整个保留
  for (const entry of readdirSync(out)) {
    if (entry === name) continue
    rmSync(join(out, entry), { recursive: true, force: true })
  }
}

if (withSetup) {
  const nsisDir = join(root, 'src-tauri/target/release/bundle/nsis')
  const setup = existsSync(nsisDir) ? readdirSync(nsisDir).find((f) => f.endsWith('-setup.exe')) : null
  if (!setup) throw new Error('没找到 NSIS 安装包（bundle/nsis/*-setup.exe）')
  copyFileSync(join(nsisDir, setup), join(out, setup))
}

mkdirSync(appDir, { recursive: true })
copyFileSync(exe, join(appDir, `${name}.exe`))

if (singleFile) {
  writeFileSync(
    join(appDir, '使用说明.txt'),
    [
      '本程序为单文件免安装版。',
      '1. 只拷这一个 exe 就能用，不需要安装。',
      '2. 数据存在 %APPDATA% 下，换电脑不会自动带走；要数据随身带，请改用「文件夹版」。',
      '3. 删除 exe 不会删数据，需要手动清理数据目录。',
      '4. 首次运行若被拦截：点「更多信息 → 仍要运行」；被 360/火绒拦截时选允许，并把程序目录加入信任区。',
    ].join('\r\n'),
    'utf8',
  )
} else {
  const data = join(appDir, 'data')
  for (const sub of SUBS) mkdirSync(join(data, sub), { recursive: true })
  writeFileSync(join(data, '.portable'), `portable ${version}\n`, 'utf8')
  if (existsSync(join(root, 'resources'))) {
    copyTree(join(root, 'resources'), join(data, 'resource'))
  }
  writeFileSync(
    join(data, '使用说明.txt'),
    [
      '本程序为便携版（文件夹版）。',
      '1. 双击「' + name + '.exe」启动；设置、备份、日志都在 data 目录里；导出默认在 data\\export，也可在「设置 → 导出位置」改到别的文件夹。',
      '2. 换电脑请把整个文件夹一起拷走，不要只拷 exe；升级时只替换 exe，data 原样保留。',
      '3. 不要放在 C:\\Program Files 或网络盘下运行；首次运行若提示「Windows 已保护你的电脑」，点「更多信息 → 仍要运行」；被 360/火绒拦截时选允许，并把程序目录加入信任区。本程序不联网上传任何数据。',
    ].join('\r\n'),
    'utf8',
  )
}

check()
console.log('成品：', appDir)
if (withSetup) console.log('安装包：', join(out, readdirSync(out).find((n) => n.endsWith('-setup.exe'))))

// 打包后清场：只删白名单里的构建缓存/测试产物，.git、示例图、源码、README、锁文件一律不动。
// 编译缓存正常情况下在 CARGO_TARGET_DIR/smart-calculator（见文件开头），属于工具链目录，
// 这里**不删**——留着下次打包才快；要腾空间请自己手动删那个目录。
const alwaysClean = ['dist', '_dev']
const depClean = ['src-tauri/target', 'src-tauri/gen', 'node_modules']
const clean = [...alwaysClean, ...(keepDeps ? [] : depClean)]
for (const rel of clean) {
  const p = join(root, rel)
  if (existsSync(p)) {
    try {
      rmSync(p, { recursive: true, force: true })
      console.log('已清理', rel)
    } catch (e) {
      // 回归测试的 _dev/verify 有上千个文件，批量删除会被 safe-delete 守卫拦下。
      // 清场失败不该让整次打包报错——成品这时候已经生成好了，提示一下手动删即可。
      console.log('未能自动清理', rel, '（成品不受影响，可手动删除）：', String((e && e.message) || e).slice(0, 120))
    }
  }
}
if (keepDeps) console.log('已保留构建缓存（--keep-deps）')
