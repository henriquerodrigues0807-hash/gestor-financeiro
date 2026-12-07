import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeNextRunAt,
  isScheduleDue,
  parseNaturalMcpSchedulePrompt,
  validateScheduleInput,
  summarizeMcpExecutionResult,
  formatScheduleCadence,
} from './mcpScheduler';
import { McpSchedule } from '../types/deskcomm';

test('computeNextRunAt computes monthly day 01 before and after scheduled time', () => {
  // Before 08:00 on Dec 1, 2026 -> same day at 08:00
  const before = new Date(2026, 11, 1, 7, 30, 0, 0);
  const nextSameDay = computeNextRunAt(
    { is_active: true, frequency: 'monthly', day_of_month: 1, run_time: '08:00' },
    before
  );
  assert.ok(nextSameDay);
  const d1 = new Date(nextSameDay!);
  assert.equal(d1.getFullYear(), 2026);
  assert.equal(d1.getMonth(), 11);
  assert.equal(d1.getDate(), 1);
  assert.equal(d1.getHours(), 8);

  // After 08:00 on Dec 1, 2026 -> Jan 1, 2027 at 08:00
  const after = new Date(2026, 11, 1, 9, 0, 0, 0);
  const nextMonth = computeNextRunAt(
    { is_active: true, frequency: 'monthly', day_of_month: 1, run_time: '08:00' },
    after
  );
  assert.ok(nextMonth);
  const d2 = new Date(nextMonth!);
  assert.equal(d2.getFullYear(), 2027);
  assert.equal(d2.getMonth(), 0);
  assert.equal(d2.getDate(), 1);
});

test('computeNextRunAt clamps day 31 in February and respects paused schedules', () => {
  const jan31After = new Date(2026, 0, 31, 10, 0, 0, 0);
  const nextFeb = computeNextRunAt(
    { is_active: true, frequency: 'monthly', day_of_month: 31, run_time: '08:00' },
    jan31After
  );
  const d = new Date(nextFeb!);
  assert.equal(d.getMonth(), 1);
  assert.equal(d.getDate(), 28);

  const paused = computeNextRunAt(
    { is_active: false, frequency: 'daily', run_time: '08:00' },
    jan31After
  );
  assert.equal(paused, null);
});

test('computeNextRunAt handles daily, weekly, and once frequencies', () => {
  const ref = new Date(2026, 11, 4, 10, 0, 0, 0); // Friday Dec 4, 2026
  const nextDaily = new Date(
    computeNextRunAt({ is_active: true, frequency: 'daily', run_time: '09:00' }, ref)!
  );
  assert.equal(nextDaily.getDate(), 5);

  const nextMonday = new Date(
    computeNextRunAt({ is_active: true, frequency: 'weekly', day_of_week: 1, run_time: '08:00' }, ref)!
  );
  assert.equal(nextMonday.getDay(), 1);
  assert.equal(nextMonday.getDate(), 7);

  const oncePending = computeNextRunAt(
    { is_active: true, frequency: 'once', run_date: '2026-12-20', run_time: '12:00' },
    ref
  );
  assert.ok(oncePending);

  const onceDone = computeNextRunAt(
    {
      is_active: true,
      frequency: 'once',
      run_date: '2026-12-20',
      run_time: '12:00',
      last_run_at: '2026-12-20T15:00:00.000Z',
    },
    ref
  );
  assert.equal(onceDone, null);
});

test('isScheduleDue detects overdue vs future schedules accurately', () => {
  const base: McpSchedule = {
    id: 's1',
    user_id: 'u1',
    name: 'Contas dia 01',
    target_kind: 'tool',
    tool_name: 'list_pending_payables',
    tool_args: { overdue_only: false },
    frequency: 'monthly',
    day_of_month: 1,
    run_time: '08:00',
    is_active: true,
    next_run_at: '2026-12-01T11:00:00.000Z',
    run_count: 0,
    created_at: '2026-11-01T00:00:00.000Z',
    updated_at: '2026-11-01T00:00:00.000Z',
  };

  assert.equal(isScheduleDue(base, new Date('2026-12-01T12:00:00.000Z')), true);
  assert.equal(isScheduleDue(base, new Date('2026-12-01T10:00:00.000Z')), false);
  assert.equal(isScheduleDue({ ...base, is_active: false }, new Date('2026-12-01T12:00:00.000Z')), false);
});

test('parseNaturalMcpSchedulePrompt interprets Portuguese commands cleanly', () => {
  const s1 = parseNaturalMcpSchedulePrompt('verificar contas a pagar todo dia 01');
  assert.equal(s1.tool_name, 'list_pending_payables');
  assert.deepEqual(s1.tool_args, { overdue_only: false });
  assert.equal(s1.frequency, 'monthly');
  assert.equal(s1.day_of_month, 1);

  const s2 = parseNaturalMcpSchedulePrompt('verificar contas vencidas toda segunda às 09:30');
  assert.equal(s2.tool_name, 'list_pending_payables');
  assert.deepEqual(s2.tool_args, { overdue_only: true });
  assert.equal(s2.frequency, 'weekly');
  assert.equal(s2.day_of_week, 1);
  assert.equal(s2.run_time, '09:30');

  const s3 = parseNaturalMcpSchedulePrompt('resumo financeiro diariamente as 18h');
  assert.equal(s3.tool_name, 'get_financial_summary');
  assert.equal(s3.frequency, 'daily');
  assert.equal(s3.run_time, '18:00');
});

test('validateScheduleInput enforces tool/resource existence and cadence bounds', () => {
  const ok = validateScheduleInput({
    name: 'Contas dia 01',
    target_kind: 'tool',
    tool_name: 'list_pending_payables',
    tool_args: { overdue_only: false },
    frequency: 'monthly',
    day_of_month: 1,
    run_time: '08:00',
  });
  assert.equal(ok.valid, true);
  assert.equal(ok.normalized?.day_of_month, 1);

  const badTool = validateScheduleInput({
    name: 'Inválido',
    target_kind: 'tool',
    tool_name: 'non_existent_tool',
    frequency: 'monthly',
    day_of_month: 1,
    run_time: '08:00',
  });
  assert.equal(badTool.valid, false);

  const badDom = validateScheduleInput({
    name: 'Dia inválido',
    target_kind: 'tool',
    tool_name: 'list_pending_payables',
    frequency: 'monthly',
    day_of_month: 45,
    run_time: '08:00',
  });
  assert.equal(badDom.valid, false);

  const badTime = validateScheduleInput({
    name: 'Hora inválida',
    target_kind: 'resource',
    resource_uri: 'financial://summary/current',
    frequency: 'daily',
    run_time: '99:99',
  });
  assert.equal(badTime.valid, false);
});

test('summarizeMcpExecutionResult and formatScheduleCadence produce readable outputs', () => {
  const summary = summarizeMcpExecutionResult('list_pending_payables', {
    jsonrpc: '2.0',
    id: 1,
    result: {
      content: [
        {
          type: 'text',
          text: JSON.stringify([
            { id: 'p1', amount: 120.5 },
            { id: 'p2', amount: 79.5 },
          ]),
        },
      ],
    },
  });
  assert.equal(summary.status, 'success');
  assert.ok(summary.summary.includes('2 conta(s)'));
  assert.ok(summary.summary.includes('200,00'));

  assert.equal(
    formatScheduleCadence({ frequency: 'monthly', day_of_month: 1, run_time: '08:00' }),
    'Todo dia 01 · 08:00'
  );
});
