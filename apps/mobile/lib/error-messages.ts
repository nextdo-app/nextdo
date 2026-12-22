/**
 * User-facing (Chinese) copy for typed `NextdoError` codes (PRD R8).
 * Screens map errors through `errorMessage` instead of surfacing raw
 * English messages; codes without a mapping fall back to the typed
 * message itself (still specific, never swallowed).
 */
import { NextdoError } from '@nextdo/core';

const ERROR_MESSAGES: Record<string, string> = {
  // Clarify / re-clarify
  'clarify.incomplete': '答案不完整，请检查后重新提交',
  'project.needs-outcome': '项目必须有明确结果（"完成"是什么样）',
  'clarify.est-minutes': '行动必须有预估时长（分钟）',
  'clarify.project-value': '项目价值需在 1–5 之间',
  'reclarify.unsupported-kind': '习惯不能重新明晰（请编辑习惯本身）',
  'reclarify.action-not-open': '只有进行中的行动可以重新明晰',
  'clarify.project-not-found': '这个项目不存在了',
  'clarify.project-not-active': '这个项目当前不是进行中状态，无法挂接',
  'review.invalid-decision': '回顾选项已失效，请刷新后重新选择',
  'review.invalid-date': '请选择尚未到达的日期，排期时间为当地 08:00',
  'review.stale-action': '行动状态已变化，请刷新回顾后重试',
  'review.already-submitted': '这次回顾已经提交，请返回回顾记录',
  // Issue #91: promotion payload backstop (the screen validates first).
  'validation.weeklyReview.somedayDecisions':
    'Someday 转换信息不完整：转为项目必须填写项目结果，标题不能为空，时长需大于 0',
  // Core invariants
  'validation.waitingForItem.waitingOn': '请填写在等谁 / 什么',
  'validation.calendarAction.startsAt': '请选择开始时间',
  'validation.calendarAction.deadline': '截止时间格式不正确',
  'validation.nextAction.deadline': '截止时间格式不正确',
  'validation.focusSession.plannedMinutes': '专注时长无效（需为 1–180 之间的整数分钟）',
  'validation.focusSession.pausedSec': '暂停时长无效',
  'validation.referenceItem.title': '请填写资料标题',
  // Storage / not-found
  'inbox.not-found': '这条收件箱记录不存在了',
  'action.not-found': '这个行动不存在了（可能已被删除）',
  'action.snooze-changed': '稍后时间已变化，请查看最新的行动列表',
  'action.not-open': '这个行动已完成或被删除，请刷新后再试',
  'action.archive-kind': '这个类型的行动不能搁置',
  'action.archive-not-open': '这个行动已完成或被删除，请刷新后再试',
  'action.has-dependents': '有未完成的行动依赖它，先处理那些行动再搁置',
  'action.dependency-cycle': '这个前置行动会与当前行动形成循环依赖，请换一个',
  'project.not-found': '这个项目不存在了',
  'trash.not-found': '这条记录已不在回收站（可能已被恢复）',
  'trash.parent-project-deleted': '所属项目已删除或不存在，请先恢复项目后再试',
  'trash.parent-habit-deleted': '所属习惯已删除或不存在，请先恢复习惯后再试',
  'somedayMaybeItem.not-found': '这条"有空再说"记录不存在了',
  'referenceItem.not-found': '这条资料不存在了（可能已被删除）',
  'waitingForItem.not-found': '这条等待事项不存在了',
  'context.not-found': '这个场景不存在了',
  'habit.not-found': '这个习惯不存在了',
  'habit.not-active': '这个习惯挑战已结束，不能继续打卡',
  'habit.checkin-date': '只能打卡今天或补卡昨天，请刷新后重试',
  'habit.checkin-outside-cycle': '这个日期不在当前挑战周期内，请刷新后重试',
  'habit.checkin-unscheduled': '这个日期未安排该习惯，请刷新后重试',
  'focusSession.not-found': '这个专注会话不存在了',
  'focusSession.not-active': '会话已结束，不能记录暂停',
  'habit.checkin-outside-window': '当前时间不在该习惯设定的时间窗口内',
};

/**
 * Map any thrown value to user-facing Chinese copy. `invalid-transition:*`
 * codes are dynamic (core `assertTransition`) — matched by prefix.
 */
export function errorMessage(error: unknown): string {
  if (error instanceof NextdoError) {
    const mapped = ERROR_MESSAGES[error.code];
    if (mapped !== undefined) return mapped;
    if (error.code.startsWith('invalid-transition:')) {
      return '这个状态变更不被允许';
    }
    return error.message;
  }
  return error instanceof Error ? error.message : String(error);
}
