"use client";
import { useCallback, useEffect, useState } from "react";
import {
  fetchAdminUsers,
  fetchAdminVerifications,
  updateAdminUserStatus,
  updateAdminVerification,
} from "@/modules/admin/service";
import type { AdminUserItem, AdminVerificationItem } from "@/modules/admin/types";
import AdminInvitationsTab from "@/modules/admin/components/AdminInvitationsTab";
import AdminUserModals from "@/modules/admin/components/AdminUserModals";
import AdminUsersTab from "@/modules/admin/components/AdminUsersTab";
import AdminVerificationsTab from "@/modules/admin/components/AdminVerificationsTab";
import type { OwnerInvitation } from "@/modules/auth/types";
import Alert from "@/components/ui/Alert";
import Button from "@/components/ui/Button";
import PageHeader from "@/components/ui/PageHeader";
import { useToast } from "@/components/ui/Toast";

type TabKey = "users" | "invitations" | "verifications";

export default function AdminUsersPage() {
  const [tab, setTab] = useState<TabKey>("users");
  const [users, setUsers] = useState<AdminUserItem[]>([]);
  const [invitations, setInvitations] = useState<OwnerInvitation[]>([]);
  const [nowMs, setNowMs] = useState(0);
  const [verifications, setVerifications] = useState<AdminVerificationItem[]>([]);
  const [migrationReady, setMigrationReady] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [q, setQ] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");

  const [detailUser, setDetailUser] = useState<AdminUserItem | null>(null);
  const [suspendTarget, setSuspendTarget] = useState<AdminUserItem | null>(null);
  const [suspendReason, setSuspendReason] = useState("");
  const [reactivateTarget, setReactivateTarget] = useState<AdminUserItem | null>(null);
  const [savingAction, setSavingAction] = useState(false);

  const [verifyTarget, setVerifyTarget] = useState<AdminVerificationItem | null>(null);
  const [verifyStatus, setVerifyStatus] = useState<
    "pendiente" | "en_revision" | "verificado" | "rechazado"
  >("pendiente");
  const [verifyEmail, setVerifyEmail] = useState(false);
  const [verifyPhone, setVerifyPhone] = useState(false);
  const [verifyNotes, setVerifyNotes] = useState("");
  const [savingVerify, setSavingVerify] = useState(false);

  const toast = useToast();

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError("");
    const [usersRes, verRes] = await Promise.all([
      fetchAdminUsers({ q, role: roleFilter, status: statusFilter }),
      fetchAdminVerifications(),
    ]);
    if (!usersRes.ok) {
      setError(usersRes.error);
      setLoading(false);
      return;
    }
    setUsers(usersRes.data.users);
    setInvitations(usersRes.data.invitations);
    setMigrationReady(usersRes.data.migrationReady);
    setNowMs(Date.now());
    if (verRes.ok) {
      setVerifications(verRes.data.verifications);
    }
    setLoading(false);
  }, [q, roleFilter, statusFilter]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadAll();
    }, 150);
    return () => clearTimeout(timer);
  }, [loadAll]);

  const handleSuspendSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!suspendTarget) return;
    setSavingAction(true);
    const res = await updateAdminUserStatus(suspendTarget.id, {
      action: "suspend",
      reason: suspendReason,
    });
    setSavingAction(false);
    if (!res.ok) {
      toast.show(res.error, "error");
      return;
    }
    toast.show("Cuenta suspendida y bloqueada en el servidor", "success");
    setSuspendTarget(null);
    setSuspendReason("");
    await loadAll();
  };

  const handleReactivateConfirm = async () => {
    if (!reactivateTarget) return;
    setSavingAction(true);
    const res = await updateAdminUserStatus(reactivateTarget.id, { action: "reactivate" });
    setSavingAction(false);
    if (!res.ok) {
      toast.show(res.error, "error");
      return;
    }
    toast.show("Cuenta reactivada sin modificar su rol", "success");
    setReactivateTarget(null);
    await loadAll();
  };

  const openVerifyModal = (item: AdminVerificationItem) => {
    setVerifyTarget(item);
    const st = item.status;
    setVerifyStatus(
      st === "en_revision" || st === "verificado" || st === "rechazado" ? st : "pendiente"
    );
    setVerifyEmail(item.email_verified);
    setVerifyPhone(item.phone_verified);
    setVerifyNotes(item.notes || "");
  };

  const handleVerifySave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!verifyTarget) return;
    setSavingVerify(true);
    const res = await updateAdminVerification(verifyTarget.user_id, {
      status: verifyStatus,
      email_verified: verifyEmail,
      phone_verified: verifyPhone,
      notes: verifyNotes,
    });
    setSavingVerify(false);
    if (!res.ok) {
      toast.show(res.error, "error");
      return;
    }
    toast.show("Verificación de propietario actualizada", "success");
    setVerifyTarget(null);
    await loadAll();
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Administración de cuentas"
        title="Usuarios, accesos y verificaciones"
        subtitle="Administra cuentas registradas, suspensiones, invitaciones de propietarios y verificaciones de identidad."
      />

      {!migrationReady && (
        <Alert variant="warning" title="Migración 0006 pendiente">
          Aplica <code>0006_admin_panel.sql</code> en Supabase antes de ejecutar suspensiones de cuentas o revisiones extendidas.
        </Alert>
      )}

      <div className="flex flex-wrap gap-2 border-b border-border pb-3" role="tablist" aria-label="Secciones de gestión de usuarios">
        {(
          [
            { key: "users", label: `Usuarios (${users.length})` },
            { key: "invitations", label: `Invitaciones (${invitations.length})` },
            { key: "verifications", label: `Verificaciones (${verifications.length})` },
          ] as const
        ).map((item) => (
          <Button
            key={item.key}
            type="button"
            role="tab"
            aria-selected={tab === item.key}
            size="sm"
            variant={tab === item.key ? "primary" : "secondary"}
            onClick={() => setTab(item.key)}
          >
            {item.label}
          </Button>
        ))}
      </div>

      {tab === "users" && (
        <AdminUsersTab
          users={users}
          loading={loading}
          error={error}
          q={q}
          roleFilter={roleFilter}
          statusFilter={statusFilter}
          onChangeQ={setQ}
          onChangeRole={setRoleFilter}
          onChangeStatus={setStatusFilter}
          onResetFilters={() => {
            setQ("");
            setRoleFilter("");
            setStatusFilter("");
          }}
          onViewDetail={setDetailUser}
          onRequestSuspend={(u) => {
            setSuspendReason("");
            setSuspendTarget(u);
          }}
          onRequestReactivate={setReactivateTarget}
        />
      )}

      {tab === "invitations" && (
        <AdminInvitationsTab invitations={invitations} nowMs={nowMs} onCreated={loadAll} />
      )}

      {tab === "verifications" && (
        <AdminVerificationsTab verifications={verifications} onOpenVerify={openVerifyModal} />
      )}

      <AdminUserModals
        detailUser={detailUser}
        onCloseDetail={() => setDetailUser(null)}
        suspendTarget={suspendTarget}
        suspendReason={suspendReason}
        onChangeSuspendReason={setSuspendReason}
        onCloseSuspend={() => setSuspendTarget(null)}
        onSubmitSuspend={(e) => void handleSuspendSubmit(e)}
        reactivateTarget={reactivateTarget}
        onCloseReactivate={() => setReactivateTarget(null)}
        onConfirmReactivate={() => void handleReactivateConfirm()}
        savingAction={savingAction}
        verifyTarget={verifyTarget}
        verifyStatus={verifyStatus}
        verifyEmail={verifyEmail}
        verifyPhone={verifyPhone}
        verifyNotes={verifyNotes}
        savingVerify={savingVerify}
        onChangeVerifyStatus={setVerifyStatus}
        onChangeVerifyEmail={setVerifyEmail}
        onChangeVerifyPhone={setVerifyPhone}
        onChangeVerifyNotes={setVerifyNotes}
        onCloseVerify={() => setVerifyTarget(null)}
        onSubmitVerify={(e) => void handleVerifySave(e)}
      />
    </div>
  );
}
