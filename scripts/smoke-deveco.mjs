import process from 'node:process'
import { AcpAgentRuntime, StdioAcpTransport } from 'dsh-runtime-acp'

const command = process.env.DEVECO_CMD ?? 'deveco'
const args = (process.env.DEVECO_ARGS ?? 'acp').split(/\s+/).filter(Boolean)
const cwd = process.env.DEVECO_CWD ?? process.cwd()
const prompt = process.env.DEVECO_PROMPT ?? '只回复：连接成功'
const runtime = new AcpAgentRuntime({
  id: 'deveco-smoke',
  displayName: 'DevEco Code (smoke)',
  transport: new StdioAcpTransport({
    command,
    args,
    shell: process.platform === 'win32',
  }),
})

const timer = setTimeout(() => {
  console.error('smoke test timed out after 60s')
  void runtime.dispose().finally(() => process.exit(1))
}, 60_000)

try {
  console.log('runtime:', runtime.descriptor)
  const session = await runtime.createSession({ cwd })
  console.log('session:', session)
  console.log('modes:', runtime.descriptor.modes)
  console.log('models:', runtime.descriptor.models)
  for await (const event of runtime.prompt(session.id, { text: prompt })) {
    console.log(JSON.stringify(event))
  }
  await runtime.close(session.id)
  await runtime.dispose()
  console.log('ACP smoke test completed')
} catch (error) {
  console.error(error)
  await runtime.dispose().catch(() => {})
  process.exitCode = 1
} finally {
  clearTimeout(timer)
}
