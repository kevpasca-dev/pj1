'use client';

import { APPROVAL_FLOW_MAX_STEPS, APPROVER_TYPE_LABEL } from '@hris/shared';
import { Button, Card, Input, Label } from '@hris/ui';
import { useState, useTransition } from 'react';
import { Badge, NativeSelect } from '@/components/fields';
import { FormMessage } from '@/components/form-field';
import type { ApprovalFlowItem } from '@/lib/hris/types';
import { type ActionState, resetFlowAction, saveFlowAction } from '../../notifikasi/actions';

type StepDraft = {
  key: number;
  approverType: ApprovalFlowItem['steps'][number]['approverType'];
  roleId: string;
};

let nextKey = 1;

export function FlowEditor({
  flow,
  roles,
}: {
  flow: ApprovalFlowItem;
  roles: { id: string; code: string; name: string }[];
}) {
  const [name, setName] = useState(flow.name);
  const [isActive, setIsActive] = useState(flow.configured ? flow.isActive : true);
  const [steps, setSteps] = useState<StepDraft[]>(() =>
    flow.steps.map((s) => ({
      key: nextKey++,
      approverType: s.approverType,
      roleId: s.roleId ?? '',
    })),
  );
  const [result, setResult] = useState<ActionState | null>(null);
  const [pending, startTransition] = useTransition();

  const update = (key: number, patch: Partial<StepDraft>) =>
    setSteps((prev) => prev.map((s) => (s.key === key ? { ...s, ...patch } : s)));
  const move = (index: number, delta: number) =>
    setSteps((prev) => {
      const next = [...prev];
      const [item] = next.splice(index, 1);
      next.splice(index + delta, 0, item!);
      return next;
    });

  return (
    <Card className="space-y-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">{flow.label}</h2>
        <Badge tone={flow.configured ? (flow.isActive ? 'success' : 'neutral') : 'info'}>
          {flow.configured
            ? flow.isActive
              ? 'Dikonfigurasi'
              : 'Nonaktif (pakai bawaan)'
            : 'Bawaan'}
        </Badge>
      </div>
      <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
        <div className="space-y-1.5">
          <Label htmlFor={`name-${flow.requestType}`}>Nama alur</Label>
          <Input
            id={`name-${flow.requestType}`}
            value={name}
            maxLength={100}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={isActive}
            onChange={(e) => setIsActive(e.target.checked)}
          />
          Aktif
        </label>
      </div>

      <ol className="space-y-2">
        {steps.map((step, index) => (
          <li key={step.key} className="flex flex-wrap items-center gap-2 rounded-lg border p-2">
            <span className="bg-muted flex size-7 items-center justify-center rounded-full text-sm font-semibold">
              {index + 1}
            </span>
            <NativeSelect
              aria-label={`Penyetuju langkah ${index + 1}`}
              className="w-48"
              value={step.approverType}
              onChange={(e) =>
                update(step.key, { approverType: e.target.value as StepDraft['approverType'] })
              }
            >
              {(['DIRECT_MANAGER', 'DEPARTMENT_HEAD', 'ROLE'] as const).map((type) => (
                <option key={type} value={type}>
                  {APPROVER_TYPE_LABEL[type]}
                </option>
              ))}
            </NativeSelect>
            {step.approverType === 'ROLE' ? (
              <NativeSelect
                aria-label={`Peran langkah ${index + 1}`}
                className="w-48"
                value={step.roleId}
                onChange={(e) => update(step.key, { roleId: e.target.value })}
              >
                <option value="">Pilih peran…</option>
                {roles.map((role) => (
                  <option key={role.id} value={role.id}>
                    {role.name}
                  </option>
                ))}
              </NativeSelect>
            ) : null}
            <div className="ml-auto flex gap-1">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={index === 0}
                aria-label="Naikkan langkah"
                onClick={() => move(index, -1)}
              >
                ↑
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={index === steps.length - 1}
                aria-label="Turunkan langkah"
                onClick={() => move(index, 1)}
              >
                ↓
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={steps.length === 1}
                aria-label="Hapus langkah"
                onClick={() => setSteps((prev) => prev.filter((s) => s.key !== step.key))}
              >
                ✕
              </Button>
            </div>
          </li>
        ))}
      </ol>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={steps.length >= APPROVAL_FLOW_MAX_STEPS}
          onClick={() =>
            setSteps((prev) => [...prev, { key: nextKey++, approverType: 'ROLE', roleId: '' }])
          }
        >
          + Tambah langkah
        </Button>
        <span className="flex-1" />
        {flow.configured ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={pending}
            onClick={() => {
              if (!window.confirm(`Kembalikan alur ${flow.label} ke bawaan?`)) return;
              startTransition(async () => setResult(await resetFlowAction(flow.requestType)));
            }}
          >
            Kembalikan ke bawaan
          </Button>
        ) : null}
        <Button
          type="button"
          size="sm"
          disabled={pending}
          onClick={() =>
            startTransition(async () =>
              setResult(
                await saveFlowAction(flow.requestType, {
                  name,
                  isActive,
                  steps: steps.map((s) => ({
                    approverType: s.approverType,
                    roleId: s.approverType === 'ROLE' ? s.roleId || null : null,
                  })),
                }),
              ),
            )
          }
        >
          {pending ? 'Menyimpan…' : 'Simpan alur'}
        </Button>
      </div>
      {result?.error ? <FormMessage type="error">{result.error}</FormMessage> : null}
      {result?.ok ? <FormMessage type="success">{result.message}</FormMessage> : null}
    </Card>
  );
}
