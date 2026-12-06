import { z } from 'zod'
import { CronExpressionParser } from 'cron-parser'
import type { ReviewConnectors } from '../review.ts'
import { cronNext, defaultTimezone } from '../routine-schedule.ts'
import type { ConnectorService } from './connector-service.ts'

const count = z.object({ total: z.number().int().nonnegative() })

export function connectorReview(connectors: Pick<ConnectorService, 'invokeTool'>): ReviewConnectors {
  return {
    async unreadMail(uid) {
      const result = await connectors.invokeTool(uid, 'gmail.search', { query: 'is:unread', maxResults: 25 })
      return count.parse(result.data).total
    },
    async eventsToday(uid, now) {
      const end = cronNext('0 0 * * *', defaultTimezone, now)
      const start = CronExpressionParser.parse('0 0 * * *', { tz: defaultTimezone, currentDate: end }).prev().getTime()
      const result = await connectors.invokeTool(uid, 'calendar.list', {
        timeMin: new Date(start).toISOString(), timeMax: new Date(end).toISOString(), maxResults: 50,
      })
      return count.parse(result.data).total
    },
  }
}
