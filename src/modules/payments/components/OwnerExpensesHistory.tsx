"use client";
import { Receipt, Trash2 } from "lucide-react";
import type { ExpenseItem } from "@/modules/payments/types";
import Button from "@/components/ui/Button";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import EmptyState from "@/components/ui/EmptyState";

export default function OwnerExpensesHistory({
  expenses,
  propNameById,
  onRequestDelete,
}: {
  expenses: ExpenseItem[];
  propNameById: Map<string, string>;
  onRequestDelete: (expense: ExpenseItem) => void;
}) {
  return (
    <Card>
      <CardHeader>
        <h2 className="font-semibold text-foreground">Historial de gastos</h2>
        <p className="text-xs text-muted">
          Egresos asociados a mantenimiento, administración o impuestos por inmueble.
        </p>
      </CardHeader>
      <CardBody>
        {expenses.length === 0 ? (
          <EmptyState
            icon={<Receipt className="h-6 w-6" />}
            title="Sin gastos registrados"
            message="Los egresos por mantenimiento, impuestos o administración aparecerán aquí."
          />
        ) : (
          <ul className="flex flex-col gap-2.5">
            {expenses.map((e) => (
              <li
                key={e.id}
                className="flex flex-col justify-between gap-2 rounded-xl border border-border p-3.5 text-sm transition-colors hover:border-primary/30 sm:flex-row sm:items-center"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-semibold text-foreground">{e.type || "Gasto"}</p>
                    <span className="font-bold tabular-nums text-red-700 dark:text-red-400">
                      -${Number(e.amount || 0).toLocaleString("es-CO")}
                    </span>
                  </div>
                  <p className="text-xs text-muted">
                    {propNameById.get(e.property_id || "") || "Inmueble"} · Período: {e.period || "N/A"}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => onRequestDelete(e)}
                  className="self-start text-red-700 hover:bg-red-500/10 dark:text-red-400 sm:self-auto"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                  <span>Eliminar</span>
                </Button>
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}
