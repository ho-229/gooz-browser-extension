import type { MessageKey } from './messages';
import { t } from './i18n';
import type { XPinIssue } from './x-api-page';

const reasons: Record<Exclude<XPinIssue['code'], 'metadata'>, MessageKey> = {
  'rate-limit': 'pins.rateLimited',
  denied: 'pins.rejected',
  unavailable: 'pins.unavailable',
  response: 'pins.response',
  network: 'pins.network',
  timeout: 'pins.timeout',
  missing: 'pins.missing',
  cooldown: 'pins.paused',
};

export function pinNotice(issue?: XPinIssue): string {
  if (!issue || issue.code === 'metadata') return '';
  return `${t(reasons[issue.code])}${issue.status === undefined ? '' : ` HTTP ${issue.status}${issue.apiCode === undefined ? '' : ` · X ${issue.apiCode}`}`}`;
}
