'use client';

import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@hris/ui';
import Link from 'next/link';
import { useActionState, useEffect, useState, useTransition } from 'react';
import { Badge, SelectField } from '@/components/fields';
import { FormField, FormMessage } from '@/components/form-field';
import type { DepartmentNode, Position } from '@/lib/hris/types';
import {
  type OrgActionState,
  deleteOrgItemAction,
  saveDepartmentAction,
  savePositionAction,
} from './actions';

type Editing =
  | { kind: 'department'; item: Partial<DepartmentNode> }
  | { kind: 'position'; item: Partial<Position> }
  | null;

function flatten(nodes: DepartmentNode[], depth = 0): { node: DepartmentNode; depth: number }[] {
  return nodes.flatMap((node) => [{ node, depth }, ...flatten(node.children, depth + 1)]);
}

function descendantIds(node: DepartmentNode): Set<string> {
  return new Set([node.id, ...node.children.flatMap((c) => [...descendantIds(c)])]);
}

export function OrgManager({
  tree,
  positions,
  canManage,
  companyId,
}: {
  tree: DepartmentNode[];
  positions: Position[];
  canManage: boolean;
  companyId?: string;
}) {
  const [editing, setEditing] = useState<Editing>(null);
  const [message, setMessage] = useState<{ type: 'error' | 'success'; text: string } | null>(null);
  const [deleting, startDelete] = useTransition();
  const rows = flatten(tree);

  function remove(kind: 'departments' | 'positions', id: string, name: string) {
    if (!window.confirm(`Hapus "${name}"?`)) return;
    startDelete(async () => {
      const result = await deleteOrgItemAction(kind, id);
      setMessage(
        result.error
          ? { type: 'error', text: result.error }
          : { type: 'success', text: `"${name}" dihapus.` },
      );
    });
  }

  return (
    <div className="space-y-4">
      {message ? <FormMessage type={message.type}>{message.text}</FormMessage> : null}
      <div className="grid gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader className="flex flex-row items-start justify-between gap-2 space-y-0">
            <div>
              <CardTitle className="text-base">Struktur departemen</CardTitle>
              <CardDescription>{rows.length} departemen</CardDescription>
            </div>
            {canManage ? (
              <Button size="sm" onClick={() => setEditing({ kind: 'department', item: {} })}>
                Tambah departemen
              </Button>
            ) : null}
          </CardHeader>
          <CardContent>
            {rows.length === 0 ? (
              <p className="text-muted-foreground text-sm">Belum ada departemen.</p>
            ) : (
              <ul role="tree" aria-label="Struktur departemen" className="space-y-1">
                {rows.map(({ node, depth }) => (
                  <li
                    key={node.id}
                    role="treeitem"
                    aria-level={depth + 1}
                    aria-selected={false}
                    className="hover:bg-muted/50 flex flex-wrap items-center justify-between gap-2 rounded-md py-1.5 pr-2"
                    style={{ paddingLeft: `${depth * 1.5 + 0.5}rem` }}
                  >
                    <div className="min-w-0">
                      <span className="text-muted-foreground mr-1" aria-hidden="true">
                        {depth > 0 ? '└' : '▪'}
                      </span>
                      <span className="font-medium">{node.name}</span> <Badge>{node.code}</Badge>
                      <span className="text-muted-foreground ml-2 text-xs">
                        {node.employeeCount} karyawan
                        {node.head ? ` · Kepala: ${node.head.fullName}` : ''}
                      </span>
                    </div>
                    <div className="flex gap-1">
                      <Link
                        href={`/karyawan?departmentId=${node.id}${companyId ? `&companyId=${companyId}` : ''}`}
                        className="hover:bg-accent rounded-md px-2 py-1 text-xs"
                      >
                        Karyawan
                      </Link>
                      {canManage ? (
                        <>
                          <button
                            type="button"
                            className="hover:bg-accent rounded-md px-2 py-1 text-xs"
                            onClick={() => setEditing({ kind: 'department', item: node })}
                          >
                            Ubah
                          </button>
                          <button
                            type="button"
                            className="text-destructive hover:bg-destructive/10 rounded-md px-2 py-1 text-xs"
                            disabled={deleting}
                            onClick={() => remove('departments', node.id, node.name)}
                          >
                            Hapus
                          </button>
                        </>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-row items-start justify-between gap-2 space-y-0">
            <div>
              <CardTitle className="text-base">Jabatan</CardTitle>
              <CardDescription>Level lebih tinggi = jabatan lebih senior</CardDescription>
            </div>
            {canManage ? (
              <Button size="sm" onClick={() => setEditing({ kind: 'position', item: {} })}>
                Tambah jabatan
              </Button>
            ) : null}
          </CardHeader>
          <CardContent>
            {positions.length === 0 ? (
              <p className="text-muted-foreground text-sm">Belum ada jabatan.</p>
            ) : (
              <ul className="divide-y">
                {positions.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-2 py-2">
                    <div>
                      <p className="text-sm font-medium">{p.name}</p>
                      <p className="text-muted-foreground text-xs">
                        Level {p.level} · {p.employeeCount} karyawan
                      </p>
                    </div>
                    {canManage ? (
                      <div className="flex gap-1">
                        <button
                          type="button"
                          className="hover:bg-accent rounded-md px-2 py-1 text-xs"
                          onClick={() => setEditing({ kind: 'position', item: p })}
                        >
                          Ubah
                        </button>
                        <button
                          type="button"
                          className="text-destructive hover:bg-destructive/10 rounded-md px-2 py-1 text-xs"
                          disabled={deleting}
                          onClick={() => remove('positions', p.id, p.name)}
                        >
                          Hapus
                        </button>
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      <Dialog open={!!editing} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent>
          {editing?.kind === 'department' ? (
            <DepartmentForm
              key={editing.item.id ?? 'new'}
              item={editing.item}
              rows={rows}
              companyId={companyId}
              onDone={(text) => {
                setEditing(null);
                setMessage({ type: 'success', text });
              }}
            />
          ) : editing?.kind === 'position' ? (
            <PositionForm
              key={editing.item.id ?? 'new'}
              item={editing.item}
              companyId={companyId}
              onDone={(text) => {
                setEditing(null);
                setMessage({ type: 'success', text });
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function DepartmentForm({
  item,
  rows,
  companyId,
  onDone,
}: {
  item: Partial<DepartmentNode>;
  rows: { node: DepartmentNode; depth: number }[];
  companyId?: string;
  onDone: (message: string) => void;
}) {
  const [state, action, pending] = useActionState<OrgActionState | null, FormData>(
    saveDepartmentAction,
    null,
  );
  useEffect(() => {
    if (state?.ok) onDone(item.id ? 'Departemen diperbarui.' : 'Departemen ditambahkan.');
  }, [state, item.id, onDone]);

  // Departemen tidak boleh menjadi induk dirinya sendiri / turunannya.
  const excluded = item.id ? descendantIds(item as DepartmentNode) : new Set<string>();
  return (
    <form action={action} className="space-y-4" noValidate>
      <DialogHeader>
        <DialogTitle>{item.id ? 'Ubah departemen' : 'Tambah departemen'}</DialogTitle>
        <DialogDescription>Kode unik per perusahaan, mis. HR, FIN, OPS.</DialogDescription>
      </DialogHeader>
      {state?.error ? <FormMessage type="error">{state.error}</FormMessage> : null}
      {item.id ? <input type="hidden" name="id" value={item.id} /> : null}
      {companyId ? <input type="hidden" name="companyId" value={companyId} /> : null}
      <FormField
        name="name"
        label="Nama"
        required
        defaultValue={item.name}
        errors={state?.fieldErrors?.name}
      />
      <FormField
        name="code"
        label="Kode"
        required
        defaultValue={item.code}
        errors={state?.fieldErrors?.code}
      />
      <SelectField
        name="parentId"
        label="Induk"
        placeholder="— Departemen utama —"
        defaultValue={item.parentId ?? ''}
        options={rows
          .filter(({ node }) => !excluded.has(node.id))
          .map(({ node, depth }) => ({
            value: node.id,
            label: `${' '.repeat(depth)}${node.name}`,
          }))}
        errors={state?.fieldErrors?.parentId}
      />
      <DialogFooter>
        <Button type="submit" disabled={pending}>
          {pending ? 'Menyimpan…' : 'Simpan'}
        </Button>
      </DialogFooter>
    </form>
  );
}

function PositionForm({
  item,
  companyId,
  onDone,
}: {
  item: Partial<Position>;
  companyId?: string;
  onDone: (message: string) => void;
}) {
  const [state, action, pending] = useActionState<OrgActionState | null, FormData>(
    savePositionAction,
    null,
  );
  useEffect(() => {
    if (state?.ok) onDone(item.id ? 'Jabatan diperbarui.' : 'Jabatan ditambahkan.');
  }, [state, item.id, onDone]);
  return (
    <form action={action} className="space-y-4" noValidate>
      <DialogHeader>
        <DialogTitle>{item.id ? 'Ubah jabatan' : 'Tambah jabatan'}</DialogTitle>
      </DialogHeader>
      {state?.error ? <FormMessage type="error">{state.error}</FormMessage> : null}
      {item.id ? <input type="hidden" name="id" value={item.id} /> : null}
      {companyId ? <input type="hidden" name="companyId" value={companyId} /> : null}
      <FormField
        name="name"
        label="Nama jabatan"
        required
        defaultValue={item.name}
        errors={state?.fieldErrors?.name}
      />
      <FormField
        name="level"
        type="number"
        min={1}
        max={20}
        label="Level"
        defaultValue={item.level ?? 1}
        errors={state?.fieldErrors?.level}
      />
      <DialogFooter>
        <Button type="submit" disabled={pending}>
          {pending ? 'Menyimpan…' : 'Simpan'}
        </Button>
      </DialogFooter>
    </form>
  );
}
