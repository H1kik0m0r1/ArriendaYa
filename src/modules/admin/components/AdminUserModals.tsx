"use client";
import { CheckCircle2 } from "lucide-react";
import type { AdminUserItem, AdminVerificationItem } from "@/modules/admin/types";
import { ADMIN_ROLE_LABELS } from "@/modules/admin/components/AdminUsersTab";
import Alert from "@/components/ui/Alert";
import Button from "@/components/ui/Button";
import ConfirmModal from "@/components/ui/ConfirmModal";
import { Modal } from "@/components/ui/Modal";
import Select from "@/components/ui/Select";
import Textarea from "@/components/ui/Textarea";

export default function AdminUserModals({
  detailUser,
  onCloseDetail,
  suspendTarget,
  suspendReason,
  onChangeSuspendReason,
  onCloseSuspend,
  onSubmitSuspend,
  reactivateTarget,
  onCloseReactivate,
  onConfirmReactivate,
  savingAction,
  verifyTarget,
  verifyStatus,
  verifyEmail,
  verifyPhone,
  verifyNotes,
  savingVerify,
  onChangeVerifyStatus,
  onChangeVerifyEmail,
  onChangeVerifyPhone,
  onChangeVerifyNotes,
  onCloseVerify,
  onSubmitVerify,
}: {
  detailUser: AdminUserItem | null;
  onCloseDetail: () => void;
  suspendTarget: AdminUserItem | null;
  suspendReason: string;
  onChangeSuspendReason: (v: string) => void;
  onCloseSuspend: () => void;
  onSubmitSuspend: (e: React.FormEvent) => void;
  reactivateTarget: AdminUserItem | null;
  onCloseReactivate: () => void;
  onConfirmReactivate: () => void;
  savingAction: boolean;
  verifyTarget: AdminVerificationItem | null;
  verifyStatus: "pendiente" | "en_revision" | "verificado" | "rechazado";
  verifyEmail: boolean;
  verifyPhone: boolean;
  verifyNotes: string;
  savingVerify: boolean;
  onChangeVerifyStatus: (v: "pendiente" | "en_revision" | "verificado" | "rechazado") => void;
  onChangeVerifyEmail: (v: boolean) => void;
  onChangeVerifyPhone: (v: boolean) => void;
  onChangeVerifyNotes: (v: string) => void;
  onCloseVerify: () => void;
  onSubmitVerify: (e: React.FormEvent) => void;
}) {
  return (
    <>
      <Modal open={Boolean(detailUser)} onClose={onCloseDetail} title="Detalle de usuario" className="max-w-md">
        {detailUser && (
          <div className="space-y-2 text-sm">
            <p><span className="font-medium text-muted">ID:</span> <code className="break-all text-xs">{detailUser.id}</code></p>
            <p><span className="font-medium text-muted">Nombre:</span> {detailUser.full_name || "No registrado"}</p>
            <p><span className="font-medium text-muted">Correo:</span> {detailUser.email}</p>
            <p><span className="font-medium text-muted">Teléfono:</span> {detailUser.phone || "No registrado"}</p>
            <p><span className="font-medium text-muted">Rol:</span> {ADMIN_ROLE_LABELS[detailUser.role] || detailUser.role}</p>
            <p><span className="font-medium text-muted">Estado:</span> {detailUser.suspended_at ? "Suspendido" : "Activo"}</p>
            {detailUser.suspended_at && (
              <Alert variant="error">
                Suspendido el {new Date(detailUser.suspended_at).toLocaleString("es-CO")}.{" "}
                {detailUser.suspended_reason ? `Motivo: ${detailUser.suspended_reason}` : ""}
              </Alert>
            )}
          </div>
        )}
      </Modal>

      <Modal
        open={Boolean(suspendTarget)}
        onClose={onCloseSuspend}
        title="Suspender cuenta de usuario"
        className="max-w-md"
      >
        <form onSubmit={onSubmitSuspend} className="space-y-4">
          <Alert variant="warning">
            La cuenta de <strong>{suspendTarget?.email}</strong> quedará bloqueada en el servidor, en Supabase Auth y en cualquier sesión activa.
          </Alert>
          <Textarea
            label="Motivo de la suspensión"
            rows={3}
            required
            placeholder="Describe el motivo administrativo de la suspensión..."
            value={suspendReason}
            onChange={(e) => onChangeSuspendReason(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={onCloseSuspend}>
              Cancelar
            </Button>
            <Button type="submit" variant="danger" loading={savingAction}>
              Confirmar suspensión
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmModal
        open={Boolean(reactivateTarget)}
        onClose={onCloseReactivate}
        onConfirm={onConfirmReactivate}
        title="Reactivar cuenta"
        message={`¿Deseas reactivar la cuenta "${reactivateTarget?.email || ""}" manteniendo su rol original (${reactivateTarget?.role || ""})?`}
        confirmLabel="Sí, reactivar"
        cancelLabel="Cancelar"
        loading={savingAction}
      />

      <Modal
        open={Boolean(verifyTarget)}
        onClose={onCloseVerify}
        title="Revisar verificación de propietario"
        className="max-w-md"
      >
        <form onSubmit={onSubmitVerify} className="space-y-4">
          <p className="text-xs text-muted">{verifyTarget?.full_name || verifyTarget?.email}</p>
          <Select
            label="Estado de verificación"
            value={verifyStatus}
            onChange={(e) =>
              onChangeVerifyStatus(
                e.target.value as "pendiente" | "en_revision" | "verificado" | "rechazado"
              )
            }
            options={[
              { value: "pendiente", label: "Pendiente" },
              { value: "en_revision", label: "En revisión" },
              { value: "verificado", label: "Verificado" },
              { value: "rechazado", label: "Rechazado" },
            ]}
          />
          <label className="flex cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={verifyEmail}
              onChange={(e) => onChangeVerifyEmail(e.target.checked)}
              className="h-4 w-4 rounded border-border accent-primary"
            />
            <span>Correo verificado</span>
          </label>
          <label className="flex cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={verifyPhone}
              onChange={(e) => onChangeVerifyPhone(e.target.checked)}
              className="h-4 w-4 rounded border-border accent-primary"
            />
            <span>Teléfono verificado</span>
          </label>
          <Textarea
            label="Notas administrativas"
            rows={3}
            placeholder="Observaciones internas de la revisión..."
            value={verifyNotes}
            onChange={(e) => onChangeVerifyNotes(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={onCloseVerify}>
              Cancelar
            </Button>
            <Button type="submit" loading={savingVerify}>
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              <span>Guardar revisión</span>
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
