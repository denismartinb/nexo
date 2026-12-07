import { test as nodeTest, type TestContext } from 'node:test'
import { asUser } from './user-context.ts'
// Owned-domain tests use an explicit identity, not a production fallback.
export const test = (name: string, work: (context: TestContext) => void | Promise<void>) =>
  nodeTest(name, context => asUser({ uid: 'test-user', email: 'test@example.org' }, () => work(context)))
