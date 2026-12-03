"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Clock, Printer, TrendingDown, TrendingUp, Wallet } from "lucide-react";
import { getBogotaTodayIso } from "@/lib/date/bogota";
import { resolvePrivateFileUrl } from "@/lib/storage/private-files";
import { PAYABLE_CONTRACT_STATUSES } from "@/modules/contracts/types";
import { listFinancesData, listOwnerFinancesExtras } from "@/modules/payments/repository";
import {
  expenseFormSchema,
  paymentFormSchema,
  type ExpenseFormValues,
  type PaymentFormValues,
} from "@/modules/payments/schemas";
import {
  calculateConfirmedIncome,
  calculatePendingIncome,
  calculateTotalExpenses,
  confirmPayment,
  recordOwnerCharge,
  recordOwnerExpense,
  rejectPayment,
  removeOwnerExpense,
} from "@/modules/payments/service";
import type { ContractOption, ExpenseItem, OwnerPropertyOption, PaymentItem } from "@/modules/payments/types";
import OwnerExpensesHistory from "@/modules/payments/components/OwnerExpensesHistory";
import OwnerPaymentsHistory from "@/modules/payments/components/OwnerPaymentsHistory";
import RentalCalculatorCard from "@/modules/payments/components/RentalCalculatorCard";
import Button from "@/components/ui/Button";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import ConfirmModal from "@/components/ui/ConfirmModal";
import Input from "@/components/ui/Input";
import MoneyInput from "@/components/ui/MoneyInput";
import PageHeader from "@/components/ui/PageHeader";
import Select from "@/components/ui/Select";
import { ListSkeleton, StatGridSkeleton } from "@/components/ui/Skeleton";
import StatCard from "@/components/ui/StatCard";
import { useToast } from "@/components/ui/Toast";

export default function FinancesPage() {
  const [payments, setPayments] = useState<PaymentItem[]>([]);
  const [contracts, setContracts] = useState<ContractOption[]>([]);
  const [properties, setProperties] = useState<OwnerPropertyOption[]>([]);
  const [expenses, setExpenses] = useState<ExpenseItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [rejectTarget, setRejectTarget] = useState<PaymentItem | null>(null);
  const [deleteExpenseTarget, setDeleteExpenseTarget] = useState<ExpenseItem | null>(null);
  const [busyAction, setBusyAction] = useState(false);
  const toast = useToast();

  const {
    register,
    handleSubmit,
    control,
    getValues,
    setValue,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<PaymentFormValues>({
    resolver: zodResolver(paymentFormSchema),
    mode: "onTouched",
    defaultValues: { contractId: "", concept: "", amount: "" },
  });

  const {
    register: registerExp,
    handleSubmit: handleExpSubmit,
    control: expControl,
    getValues: getExpValues,
    setValue: setExpValue,
    reset: resetExp,
    formState: { errors: expErrors, isSubmitting: savingExp },
  } = useForm<ExpenseFormValues>({
    resolver: zodResolver(expenseFormSchema),
    mode: "onTouched",
    defaultValues: { propertyId: "", type: "", amount: "", period: getBogotaTodayIso().slice(0, 7) },
  });

  const payableContracts = useMemo(
    () =>
      contracts.filter(
        (c) =>
          !c.status ||
          PAYABLE_CONTRACT_STATUSES.includes(
            c.status as (typeof PAYABLE_CONTRACT_STATUSES)[number]
          )
      ),
    [contracts]
  );

  const contractNameById = useMemo(
    () => new Map(contracts.map((c) => [c.id, c.property?.name || "Contrato"])),
    [contracts]
  );

  const loadData = useCallback(async () => {
    const [{ contracts: conList, payments: payList }, { properties: propList, expenses: expList }] =
      await Promise.all([listFinancesData("owner"), listOwnerFinancesExtras()]);
    setContracts(conList);
    setPayments(payList);
    setProperties(propList);
    setExpenses(expList);
    const selectable = conList.filter(
      (c) =>
        !c.status ||
        PAYABLE_CONTRACT_STATUSES.includes(
          c.status as (typeof PAYABLE_CONTRACT_STATUSES)[number]
        )
    );
    const currentContractId = getValues("contractId");
    if (!currentContractId || !selectable.some((c) => c.id === currentContractId)) {
      setValue("contractId", selectable[0]?.id ?? "");
    }
    if (!getExpValues("propertyId") && propList[0]?.id) {
      setExpValue("propertyId", propList[0].id);
    }
    setLoading(false);
  }, [getExpValues, getValues, setExpValue, setValue]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadData();
    }, 0);
    return () => clearTimeout(timer);
  }, [loadData]);

  const onAddPayment = async (values: PaymentFormValues) => {
    const target = contracts.find((c) => c.id === values.contractId);
    const res = await recordOwnerCharge(values, target?.tenant_id ?? null);
    if (!res.ok) {
      toast.show(res.error, "error");
      return;
    }
    toast.show("Cobro registrado", "success");
    reset({ contractId: values.contractId, concept: "", amount: "" });
    await loadData();
  };

  const onAddExpense = async (values: ExpenseFormValues) => {
    const res = await recordOwnerExpense(values);
    if (!res.ok) {
      toast.show(res.error, "error");
      return;
    }
    toast.show("Gasto registrado", "success");
    resetExp({ propertyId: values.propertyId, type: "", amount: "", period: values.period });
    await loadData();
  };

  const handleConfirm = async (id: string) => {
    const res = await confirmPayment(id);
    if (!res.ok) {
      toast.show(res.error, "error");
      return;
    }
    toast.show("Pago confirmado", "success");
    await loadData();
  };

  const onConfirmReject = async () => {
    if (!rejectTarget) return;
    setBusyAction(true);
    const res = await rejectPayment(rejectTarget.id);
    setBusyAction(false);
    setRejectTarget(null);
    if (!res.ok) {
      toast.show(res.error, "error");
      return;
    }
    toast.show("Pago marcado como rechazado", "info");
    await loadData();
  };

  const onConfirmDeleteExpense = async () => {
    if (!deleteExpenseTarget) return;
    setBusyAction(true);
    const res = await removeOwnerExpense(deleteExpenseTarget.id);
    setBusyAction(false);
    setDeleteExpenseTarget(null);
    if (!res.ok) {
      toast.show(res.error, "error");
      return;
    }
    toast.show("Gasto eliminado", "info");
    await loadData();
  };

  const openReceipt = async (path: string) => {
    const url = await resolvePrivateFileUrl("payment-receipts", path);
    if (!url) {
      toast.show("No se pudo abrir el comprobante", "error");
      return;
    }
    window.open(url, "_blank", "noopener,noreferrer");
  };

  const income = calculateConfirmedIncome(payments);
  const pendingIncome = calculatePendingIncome(payments);
  const totalExpenses = calculateTotalExpenses(expenses);
  const netBalance = income - totalExpenses;
  const propNameById = new Map(properties.map((p) => [p.id, p.name]));

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Gestión financiera"
        title="Finanzas y pagos"
        subtitle="Registra cobros y gastos por inmueble, verifica comprobantes y consulta tu balance neto."
        actions={
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="no-print"
            onClick={() => window.print()}
          >
            <Printer className="h-4 w-4" aria-hidden="true" />
            <span>Imprimir / Guardar PDF</span>
          </Button>
        }
      />

      {loading ? (
        <StatGridSkeleton count={4} columns="sm:grid-cols-2 lg:grid-cols-4" />
      ) : (
        <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard
            label="Ingresos confirmados"
            value={`$${income.toLocaleString("es-CO")}`}
            icon={Wallet}
            tone="primary"
          />
          <StatCard
            label="Pagos por confirmar"
            value={`$${pendingIncome.toLocaleString("es-CO")}`}
            icon={Clock}
            tone={pendingIncome > 0 ? "warning" : "neutral"}
            highlight={pendingIncome > 0}
          />
          <StatCard
            label="Gastos registrados"
            value={`$${totalExpenses.toLocaleString("es-CO")}`}
            icon={TrendingDown}
            tone="danger"
          />
          <StatCard
            label="Balance neto"
            value={`$${netBalance.toLocaleString("es-CO")}`}
            icon={TrendingUp}
            tone={netBalance >= 0 ? "success" : "danger"}
          />
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <h2 className="font-semibold text-foreground">Registrar cobro / pago</h2>
          </CardHeader>
          <CardBody>
            <form onSubmit={handleSubmit(onAddPayment)} className="flex flex-col gap-3.5" noValidate>
              <Select
                label="Contrato"
                error={errors.contractId?.message}
                options={
                  payableContracts.length > 0
                    ? payableContracts.map((c) => ({
                        value: c.id,
                        label: `${c.property?.name || "Contrato"} (${c.id.slice(0, 8)})`,
                      }))
                    : [{ value: "", label: "Sin contratos vigentes disponibles" }]
                }
                {...register("contractId")}
              />
              <Input
                label="Concepto"
                placeholder="Ej: Canon mensual"
                required
                error={errors.concept?.message}
                {...register("concept")}
              />
              <Controller
                control={control}
                name="amount"
                render={({ field }) => (
                  <MoneyInput
                    label="Monto"
                    value={field.value}
                    onChange={field.onChange}
                    error={errors.amount?.message}
                  />
                )}
              />
              <Button type="submit" loading={isSubmitting} disabled={!payableContracts.length}>
                Registrar cobro
              </Button>
            </form>
          </CardBody>
        </Card>

        <Card>
          <CardHeader>
            <h2 className="font-semibold text-foreground">Registrar gasto del inmueble</h2>
          </CardHeader>
          <CardBody>
            <form onSubmit={handleExpSubmit(onAddExpense)} className="flex flex-col gap-3.5" noValidate>
              <Select
                label="Propiedad"
                error={expErrors.propertyId?.message}
                options={
                  properties.length > 0
                    ? properties.map((p) => ({ value: p.id, label: p.name }))
                    : [{ value: "", label: "Sin propiedades disponibles" }]
                }
                {...registerExp("propertyId")}
              />
              <Input
                label="Tipo de gasto"
                placeholder="Ej: Mantenimiento, Predial, Administración"
                required
                error={expErrors.type?.message}
                {...registerExp("type")}
              />
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Controller
                  control={expControl}
                  name="amount"
                  render={({ field }) => (
                    <MoneyInput
                      label="Valor"
                      value={field.value}
                      onChange={field.onChange}
                      error={expErrors.amount?.message}
                    />
                  )}
                />
                <Input
                  label="Período"
                  placeholder="Ej: 2026-11"
                  required
                  error={expErrors.period?.message}
                  {...registerExp("period")}
                />
              </div>
              <Button type="submit" variant="secondary" loading={savingExp} disabled={!properties.length}>
                Guardar gasto
              </Button>
            </form>
          </CardBody>
        </Card>
      </div>

      {loading ? (
        <ListSkeleton rows={4} />
      ) : (
        <>
          <OwnerPaymentsHistory
            payments={payments}
            contractNameById={contractNameById}
            onConfirm={(id) => void handleConfirm(id)}
            onRequestReject={setRejectTarget}
            onOpenReceipt={(path) => void openReceipt(path)}
          />
          <OwnerExpensesHistory
            expenses={expenses}
            propNameById={propNameById}
            onRequestDelete={setDeleteExpenseTarget}
          />
        </>
      )}

      <RentalCalculatorCard />

      <ConfirmModal
        open={Boolean(rejectTarget)}
        onClose={() => setRejectTarget(null)}
        onConfirm={() => void onConfirmReject()}
        title="Rechazar pago"
        message={`¿Seguro que deseas marcar como rechazado el pago "${rejectTarget?.concept || "Pago"}"? Esta acción es definitiva.`}
        confirmLabel="Sí, rechazar"
        variant="danger"
        loading={busyAction}
      />

      <ConfirmModal
        open={Boolean(deleteExpenseTarget)}
        onClose={() => setDeleteExpenseTarget(null)}
        onConfirm={() => void onConfirmDeleteExpense()}
        title="Eliminar gasto"
        message={`¿Deseas eliminar el gasto "${deleteExpenseTarget?.type || "Gasto"}" del registro financiero?`}
        confirmLabel="Sí, eliminar"
        variant="danger"
        loading={busyAction}
      />
    </div>
  );
}
