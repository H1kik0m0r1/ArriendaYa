"use client";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { MailPlus, Trash2 } from "lucide-react";
import { z } from "zod";
import { formatBogotaDate } from "@/lib/date/bogota";
import {
  DEFAULT_OWNER_INVITATION_DAYS,
  getInvitationStatus,
  MAX_OWNER_INVITATION_DAYS,
  MIN_OWNER_INVITATION_DAYS,
} from "@/modules/auth/invitations";
import { createOwnerInvitation, deleteOwnerInvitation } from "@/modules/auth/service";
import type { OwnerInvitation } from "@/modules/auth/types";
import Alert from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import Button from "@/components/ui/Button";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import ConfirmModal from "@/components/ui/ConfirmModal";
import EmptyState from "@/components/ui/EmptyState";
import Input from "@/components/ui/Input";

const inviteFormSchema = z.object({
  email: z.string().trim().email("Correo inválido"),
  expiresInDays: z
    .string()
    .trim()
    .refine(
      (v) =>
        /^\d+$/.test(v) &&
        Number(v) >= MIN_OWNER_INVITATION_DAYS &&
        Number(v) <= MAX_OWNER_INVITATION_DAYS,
      `Entre ${MIN_OWNER_INVITATION_DAYS} y ${MAX_OWNER_INVITATION_DAYS} días`
    ),
});
type InviteFormValues = z.infer<typeof inviteFormSchema>;

export default function AdminInvitationsTab({
  invitations,
  nowMs,
  onCreated,
}: {
  invitations: OwnerInvitation[];
  nowMs: number;
  onCreated: () => Promise<void>;
}) {
  const [inviteMsg, setInviteMsg] = useState<{ variant: "success" | "error"; text: string } | null>(
    null
  );
  const [deleteTarget, setDeleteTarget] = useState<OwnerInvitation | null>(null);
  const [deleting, setDeleting] = useState(false);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<InviteFormValues>({
    resolver: zodResolver(inviteFormSchema),
    mode: "onTouched",
    defaultValues: { email: "", expiresInDays: String(DEFAULT_OWNER_INVITATION_DAYS) },
  });

  const onInviteSubmit = async (values: InviteFormValues) => {
    setInviteMsg(null);
    const days = Number(values.expiresInDays);
    const res = await createOwnerInvitation(values.email, days);
    if (!res.ok) {
      setInviteMsg({ variant: "error", text: res.error });
      return;
    }
    setInviteMsg({
      variant: "success",
      text: `Invitación registrada para ${res.data.email} (vigencia: ${days} día${days === 1 ? "" : "s"}).`,
    });
    reset({ email: "", expiresInDays: String(DEFAULT_OWNER_INVITATION_DAYS) });
    await onCreated();
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setInviteMsg(null);
    const res = await deleteOwnerInvitation(deleteTarget.email);
    setDeleting(false);
    const removedEmail = deleteTarget.email;
    setDeleteTarget(null);
    if (!res.ok) {
      setInviteMsg({ variant: "error", text: res.error });
      return;
    }
    setInviteMsg({ variant: "success", text: `Invitación eliminada para ${removedEmail}.` });
    await onCreated();
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <h2 className="font-semibold text-foreground">Invitar propietario</h2>
          <p className="text-xs text-muted">
            Autoriza el registro de un propietario mediante su correo electrónico con vigencia controlada (predeterminado: {DEFAULT_OWNER_INVITATION_DAYS} días).
          </p>
        </CardHeader>
        <CardBody>
          <form
            onSubmit={handleSubmit(onInviteSubmit)}
            className="flex flex-col gap-3 sm:flex-row sm:items-end"
            noValidate
          >
            <div className="flex-1">
              <Input
                label="Correo del propietario"
                type="email"
                placeholder="propietario@empresa.com"
                error={errors.email?.message}
                required
                {...register("email")}
              />
            </div>
            <div className="w-full sm:w-36">
              <Input
                label="Vigencia (días)"
                type="number"
                min={MIN_OWNER_INVITATION_DAYS}
                max={MAX_OWNER_INVITATION_DAYS}
                error={errors.expiresInDays?.message}
                required
                {...register("expiresInDays")}
              />
            </div>
            <Button type="submit" loading={isSubmitting}>
              <MailPlus className="h-4 w-4" aria-hidden="true" />
              <span>Crear invitación</span>
            </Button>
          </form>
          {inviteMsg && (
            <Alert variant={inviteMsg.variant} className="mt-3">
              {inviteMsg.text}
            </Alert>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader>
          <h2 className="font-semibold text-foreground">Invitaciones registradas</h2>
        </CardHeader>
        <CardBody>
          {invitations.length === 0 ? (
            <EmptyState
              title="No hay invitaciones registradas"
              message="Crea una invitación para habilitar el registro de un propietario."
            />
          ) : (
            <ul className="space-y-2.5 text-sm">
              {invitations.map((inv) => {
                const status = getInvitationStatus(inv, nowMs || undefined);
                const canDelete = status !== "used";
                return (
                  <li
                    key={inv.email}
                    className="flex flex-col justify-between gap-2 rounded-xl border border-border p-3.5 sm:flex-row sm:items-center"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium text-foreground">{inv.email}</p>
                      <p className="text-xs text-muted">
                        Creada: {formatBogotaDate(inv.created_at)}
                        {inv.expires_at ? ` · Expira: ${formatBogotaDate(inv.expires_at)}` : ""}
                        {inv.used_at ? ` · Utilizada: ${formatBogotaDate(inv.used_at)}` : ""}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge color={status === "used" ? "green" : status === "expired" ? "red" : "yellow"}>
                        {status === "used" ? "Utilizada" : status === "expired" ? "Expirada" : "Pendiente"}
                      </Badge>
                      {canDelete && (
                        <Button
                          type="button"
                          size="sm"
                          variant="danger"
                          onClick={() => setDeleteTarget(inv)}
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Eliminar</span>
                        </Button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </CardBody>
      </Card>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => void handleConfirmDelete()}
        title="Eliminar invitación"
        message={`¿Seguro que deseas eliminar la invitación para "${deleteTarget?.email || ""}"? Este correo ya no podrá registrarse como propietario sin una nueva invitación.`}
        confirmLabel="Sí, eliminar invitación"
        cancelLabel="Cancelar"
        variant="danger"
        loading={deleting}
      />
    </div>
  );
}
