"use client";
import { useCallback, useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { ExternalLink, FileCheck2, FolderOpen, Trash2 } from "lucide-react";
import { isDemoMode } from "@/lib/config/env";
import { resolvePrivateFileUrl } from "@/lib/storage/private-files";
import {
  addPersonalDocument,
  deletePersonalDocument,
  loadPersonalDocuments,
} from "@/modules/rental-requests/personal-docs";
import { personalDocSchema, type PersonalDocFormValues } from "@/modules/rental-requests/schemas";
import type { PersonalDocumentItem } from "@/modules/rental-requests/types";
import Alert from "@/components/ui/Alert";
import Button from "@/components/ui/Button";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import ConfirmModal from "@/components/ui/ConfirmModal";
import EmptyState from "@/components/ui/EmptyState";
import Input from "@/components/ui/Input";
import PageHeader from "@/components/ui/PageHeader";
import { useToast } from "@/components/ui/Toast";

function formatFileSize(bytes?: number): string | null {
  if (!bytes || bytes <= 0) return null;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function TenantDocumentsPage() {
  const [personal, setPersonal] = useState<PersonalDocumentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [fileInputKey, setFileInputKey] = useState(0);
  const [pendingDelete, setPendingDelete] = useState<PersonalDocumentItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const toast = useToast();
  const demo = isDemoMode();

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<PersonalDocFormValues>({
    resolver: zodResolver(personalDocSchema),
    mode: "onTouched",
    defaultValues: { type: "Cédula" },
  });

  const refreshDocuments = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    const res = await loadPersonalDocuments();
    if (!res.ok) {
      setLoadError(res.error);
      setPersonal([]);
    } else {
      setPersonal(res.data);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      void refreshDocuments();
    }, 0);
    return () => clearTimeout(timer);
  }, [refreshDocuments]);

  const onUpload = async (values: PersonalDocFormValues) => {
    if (!file) return;
    const res = await addPersonalDocument(values.type, file);
    if (!res.ok) {
      toast.show(res.error, "error");
      return;
    }
    setPersonal(res.data);
    setLoadError(null);
    setFile(null);
    setFileInputKey((k) => k + 1);
    toast.show("Documento guardado en tu biblioteca privada", "success");
  };

  const openDocument = async (doc: PersonalDocumentItem) => {
    setOpeningId(doc.id);
    try {
      if (doc.file_path) {
        const signedUrl = await resolvePrivateFileUrl("personal-documents", doc.file_path);
        if (!signedUrl) {
          toast.show("No se pudo generar el enlace seguro del documento", "error");
          return;
        }
        window.open(signedUrl, "_blank", "noopener,noreferrer");
        return;
      }
      if (doc.data) {
        window.open(doc.data, "_blank", "noopener,noreferrer");
        return;
      }
      toast.show("El archivo no está disponible para visualización", "error");
    } finally {
      setOpeningId(null);
    }
  };

  const confirmRemove = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      const res = await deletePersonalDocument(pendingDelete.id);
      if (!res.ok) {
        toast.show(res.error, "error");
        return;
      }
      setPersonal(res.data);
      toast.show("Documento eliminado", "info");
      setPendingDelete(null);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Mis documentos"
        subtitle="Guarda copias frecuentes en tu biblioteca privada y consulta el estado de tu checklist."
      />

      {demo && (
        <Alert variant="info">
          Modo demostración activo: los documentos se guardan localmente en este navegador (máx. 1 MB por archivo).
        </Alert>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader className="flex items-center gap-2">
            <FolderOpen className="h-4 w-4 text-primary" aria-hidden="true" />
            <h2 className="font-semibold text-primary-dark">Biblioteca personal privada</h2>
          </CardHeader>
          <CardBody className="space-y-4">
            {loadError && (
              <Alert variant="error" title="No se pudo cargar tu biblioteca">
                {loadError}
              </Alert>
            )}

            {loading ? (
              <div className="space-y-2">
                <div className="h-12 animate-pulse rounded-lg bg-surface-secondary" />
                <div className="h-12 animate-pulse rounded-lg bg-surface-secondary" />
              </div>
            ) : personal.length === 0 ? (
              <EmptyState
                title="Biblioteca vacía"
                message="Sube tu cédula o soportes frecuentes en Storage privado para tenerlos disponibles en cualquier dispositivo."
              />
            ) : (
              <ul className="divide-y divide-border text-sm">
                {personal.map((d) => {
                  const sizeLabel = formatFileSize(d.size_bytes);
                  return (
                    <li key={d.id} className="flex items-center justify-between gap-2 py-2.5">
                      <div className="min-w-0">
                        <p className="truncate font-medium text-foreground">{d.type}</p>
                        <p className="truncate text-xs text-muted">
                          {d.name}
                          {sizeLabel ? ` · ${sizeLabel}` : ""}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          loading={openingId === d.id}
                          onClick={() => void openDocument(d)}
                          aria-label={`Ver ${d.type}`}
                        >
                          <ExternalLink className="h-4 w-4" aria-hidden="true" />
                          <span>Ver</span>
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => setPendingDelete(d)}
                          aria-label={`Eliminar ${d.type}`}
                          className="text-red-700 hover:bg-red-500/10 dark:text-red-400"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                          <span>Eliminar</span>
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}

            <form onSubmit={handleSubmit(onUpload)} className="flex flex-col gap-3 border-t border-border pt-4" noValidate>
              <Input label="Tipo de documento" error={errors.type?.message} {...register("type")} />
              <div>
                <label htmlFor="personal-doc-file" className="mb-1 block text-xs font-medium text-muted">
                  Archivo (PDF, JPG, PNG o WEBP — máx. {demo ? "1 MB" : "10 MB"})
                </label>
                <input
                  key={fileInputKey}
                  id="personal-doc-file"
                  type="file"
                  accept=".pdf,image/jpeg,image/png,image/webp"
                  onChange={(e) => setFile(e.target.files?.[0] || null)}
                  className="block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-primary-light file:px-3 file:py-1.5 file:text-xs font-medium file:text-primary-dark hover:file:bg-primary-light/80"
                />
              </div>
              <Button type="submit" size="sm" loading={isSubmitting} disabled={!file}>
                Subir documento
              </Button>
            </form>
          </CardBody>
        </Card>

        <Card>
          <CardHeader className="flex items-center gap-2">
            <FileCheck2 className="h-4 w-4 text-primary" aria-hidden="true" />
            <h2 className="font-semibold text-primary-dark">Checklist documental</h2>
          </CardHeader>
          <CardBody className="space-y-3">
            <Alert variant="info" title="Requisitos por solicitud">
              Los documentos exigidos dependen del tipo de propiedad (vivienda o recreativo), tu perfil laboral y si cuentas con codeudor.
            </Alert>
            <p className="text-sm text-muted">
              Consulta el detalle de cada solicitud en <strong>Mis solicitudes</strong> para ver el checklist completo y el estado de revisión del propietario.
            </p>
          </CardBody>
        </Card>
      </div>

      <ConfirmModal
        open={Boolean(pendingDelete)}
        onClose={() => setPendingDelete(null)}
        onConfirm={() => void confirmRemove()}
        title="Eliminar documento"
        message={
          pendingDelete
            ? `¿Seguro que deseas eliminar "${pendingDelete.type} — ${pendingDelete.name}" de tu biblioteca personal?`
            : ""
        }
        confirmLabel="Eliminar"
        cancelLabel="Cancelar"
        variant="danger"
        loading={deleting}
      />
    </div>
  );
}
