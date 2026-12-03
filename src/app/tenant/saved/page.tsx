"use client";
import { useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { FolderHeart, Pencil, Scale, Trash2 } from "lucide-react";
import { savedListSchema, type SavedListValues } from "@/modules/properties/schemas";
import {
  createTenantSavedList,
  deleteTenantSavedList,
  loadTenantSavedData,
  renameTenantSavedList,
  togglePropertyInSavedList,
} from "@/modules/properties/service";
import type { Property, SavedPropertyList } from "@/modules/properties/types";
import PropertyCard from "@/components/property/PropertyCard";
import Button from "@/components/ui/Button";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import ConfirmModal from "@/components/ui/ConfirmModal";
import EmptyState from "@/components/ui/EmptyState";
import Input from "@/components/ui/Input";
import PageHeader from "@/components/ui/PageHeader";
import { useToast } from "@/components/ui/Toast";

export default function SavedPage() {
  const [selectedList, setSelectedList] = useState<string | null>(null);
  const [compare, setCompare] = useState<string[]>([]);
  const [busyToggle, setBusyToggle] = useState<string | null>(null);
  const [renamingListId, setRenamingListId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [savingRename, setSavingRename] = useState(false);
  const [deleteListTarget, setDeleteListTarget] = useState<SavedPropertyList | null>(null);
  const [deletingList, setDeletingList] = useState(false);
  const qc = useQueryClient();
  const toast = useToast();

  const { data, isLoading: loading } = useQuery({
    queryKey: ["tenantSaved"],
    queryFn: loadTenantSavedData,
    staleTime: 0,
  });

  const properties: Property[] = data?.properties ?? [];
  const lists: SavedPropertyList[] = data?.lists ?? [];

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<SavedListValues>({
    resolver: zodResolver(savedListSchema),
    mode: "onTouched",
    defaultValues: { name: "" },
  });

  const onCreateList = async (values: SavedListValues) => {
    const res = await createTenantSavedList(values.name);
    if (!res.ok) {
      toast.show(res.error, "error");
      return;
    }
    qc.setQueryData<{ properties: Property[]; lists: SavedPropertyList[] }>(
      ["tenantSaved"],
      (prev) => ({
        properties: prev?.properties ?? [],
        lists: [{ ...res.data, property_ids: [] }, ...(prev?.lists ?? [])],
      })
    );
    reset({ name: "" });
    toast.show("Lista creada correctamente", "success");
  };

  const handleStartRename = (list: SavedPropertyList) => {
    setRenamingListId(list.id);
    setRenameValue(list.name);
  };

  const handleSaveRename = async () => {
    if (!renamingListId) return;
    setSavingRename(true);
    const res = await renameTenantSavedList(renamingListId, renameValue);
    setSavingRename(false);
    if (!res.ok) {
      toast.show(res.error, "error");
      return;
    }
    qc.setQueryData<{ properties: Property[]; lists: SavedPropertyList[] }>(
      ["tenantSaved"],
      (prev) => ({
        properties: prev?.properties ?? [],
        lists: (prev?.lists ?? []).map((l) =>
          l.id === renamingListId ? { ...l, name: res.data.name } : l
        ),
      })
    );
    setRenamingListId(null);
    setRenameValue("");
    toast.show("Lista renombrada", "success");
  };

  const handleConfirmDeleteList = async () => {
    if (!deleteListTarget) return;
    setDeletingList(true);
    const res = await deleteTenantSavedList(deleteListTarget.id);
    setDeletingList(false);
    if (!res.ok) {
      toast.show(res.error, "error");
      return;
    }
    const deletedId = deleteListTarget.id;
    setDeleteListTarget(null);
    if (selectedList === deletedId) setSelectedList(null);
    qc.setQueryData<{ properties: Property[]; lists: SavedPropertyList[] }>(
      ["tenantSaved"],
      (prev) => ({
        properties: prev?.properties ?? [],
        lists: (prev?.lists ?? []).filter((l) => l.id !== deletedId),
      })
    );
    toast.show("Lista eliminada", "info");
  };

  const handleCardSavedChange = (propertyId: string, nextSaved: boolean) => {
    if (!nextSaved) {
      setCompare((prev) => prev.filter((x) => x !== propertyId));
      qc.setQueryData<{ properties: Property[]; lists: SavedPropertyList[] }>(
        ["tenantSaved"],
        (prev) => ({
          properties: (prev?.properties ?? []).filter((p) => p.id !== propertyId),
          lists: (prev?.lists ?? []).map((l) => ({
            ...l,
            property_ids: (l.property_ids || []).filter((x) => x !== propertyId),
          })),
        })
      );
    } else {
      void qc.invalidateQueries({ queryKey: ["tenantSaved"] });
    }
  };

  const toggleCompare = (id: string) => {
    setCompare((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : prev.length < 3 ? [...prev, id] : prev
    );
  };

  const activeListObj = lists.find((l) => l.id === selectedList) || null;
  const activeIds = new Set(activeListObj?.property_ids || []);
  const displayedProperties = activeListObj
    ? properties.filter((p) => activeIds.has(p.id))
    : properties;

  const handleToggleInActiveList = async (propertyId: string) => {
    if (!activeListObj) return;
    const included = activeIds.has(propertyId);
    setBusyToggle(propertyId);
    const res = await togglePropertyInSavedList(activeListObj.id, propertyId, included);
    setBusyToggle(null);
    if (!res.ok) {
      toast.show(res.error, "error");
      return;
    }
    qc.setQueryData<{ properties: Property[]; lists: SavedPropertyList[] }>(
      ["tenantSaved"],
      (prev) => ({
        properties: prev?.properties ?? [],
        lists: (prev?.lists ?? []).map((l) => {
          if (l.id !== activeListObj.id) return l;
          const current = l.property_ids || [];
          return {
            ...l,
            property_ids: included
              ? current.filter((x) => x !== propertyId)
              : Array.from(new Set([...current, propertyId])),
          };
        }),
      })
    );
    toast.show(included ? "Quitada de la lista" : "Agregada a la lista", "success");
  };

  const compared = properties.filter((p) => compare.includes(p.id));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Mis favoritos"
        subtitle="Organiza tus inmuebles guardados en listas y compara hasta 3 propiedades lado a lado."
        actions={
          <Link
            href="/"
            className="inline-flex min-h-[40px] items-center justify-center rounded-lg border border-border bg-card px-4 py-2 text-sm font-medium text-foreground hover:bg-primary-light/60"
          >
            Seguir buscando
          </Link>
        }
      />

      <Card>
        <CardHeader className="flex items-center gap-2">
          <FolderHeart className="h-4 w-4 text-primary" aria-hidden="true" />
          <h2 className="font-semibold text-primary-dark">Listas personalizadas</h2>
        </CardHeader>
        <CardBody className="space-y-3">
          <form onSubmit={handleSubmit(onCreateList)} className="flex flex-col gap-2 sm:flex-row sm:items-start" noValidate>
            <div className="flex-1">
              <Input
                label="Nueva lista"
                placeholder="Ej. Cerca de la universidad"
                error={errors.name?.message}
                {...register("name")}
              />
            </div>
            <div className="sm:pt-6">
              <Button type="submit" size="md" loading={isSubmitting} className="w-full sm:w-auto">
                Crear lista
              </Button>
            </div>
          </form>

          {lists.length > 0 && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setSelectedList(null)}
                aria-pressed={selectedList === null}
                className={`min-h-[36px] rounded-full px-3.5 py-1 text-xs font-medium transition-colors ${
                  selectedList === null
                    ? "bg-primary-btn text-white"
                    : "border border-border bg-card text-foreground hover:bg-primary-light/60"
                }`}
              >
                Todos ({properties.length})
              </button>
              {lists.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  onClick={() => setSelectedList(selectedList === l.id ? null : l.id)}
                  aria-pressed={selectedList === l.id}
                  className={`min-h-[36px] rounded-full px-3.5 py-1 text-xs font-medium transition-colors ${
                    selectedList === l.id
                      ? "bg-primary-btn text-white"
                      : "border border-border bg-card text-foreground hover:bg-primary-light/60"
                  }`}
                >
                  {l.name} ({l.property_ids?.length || 0})
                </button>
              ))}
            </div>
          )}

          {activeListObj && (
            <div className="space-y-3 border-t border-border pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                {renamingListId === activeListObj.id ? (
                  <div className="flex flex-1 flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={renameValue}
                      onChange={(e) => setRenameValue(e.target.value)}
                      maxLength={60}
                      aria-label="Nuevo nombre de la lista"
                      className="min-h-[36px] flex-1 rounded-lg border border-border bg-input-bg px-3 py-1 text-sm text-foreground outline-none focus:border-primary"
                    />
                    <Button
                      type="button"
                      size="sm"
                      loading={savingRename}
                      onClick={() => void handleSaveRename()}
                    >
                      Guardar
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={savingRename}
                      onClick={() => {
                        setRenamingListId(null);
                        setRenameValue("");
                      }}
                    >
                      Cancelar
                    </Button>
                  </div>
                ) : (
                  <>
                    <p className="text-xs font-medium text-muted">
                      Lista seleccionada: <span className="font-semibold text-foreground">{activeListObj.name}</span>
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => handleStartRename(activeListObj)}
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Renombrar</span>
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="danger"
                        onClick={() => setDeleteListTarget(activeListObj)}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Eliminar lista</span>
                      </Button>
                    </div>
                  </>
                )}
              </div>
              {properties.length > 0 && (
                <div>
                  <p className="mb-2 text-xs font-medium text-muted">
                    Asigna o retira tus inmuebles guardados en &ldquo;{activeListObj.name}&rdquo;:
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {properties.map((p) => {
                      const inList = activeIds.has(p.id);
                      return (
                        <Button
                          key={p.id}
                          type="button"
                          size="sm"
                          variant={inList ? "primary" : "secondary"}
                          loading={busyToggle === p.id}
                          onClick={() => void handleToggleInActiveList(p.id)}
                        >
                          {inList ? `✓ ${p.name}` : `+ ${p.name}`}
                        </Button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </CardBody>
      </Card>

      {properties.length > 0 && (
        <Card>
          <CardHeader className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Scale className="h-4 w-4 text-primary" aria-hidden="true" />
              <h2 className="font-semibold text-primary-dark">Comparador ({compare.length}/3)</h2>
            </div>
            {compare.length > 0 && (
              <Button type="button" size="sm" variant="ghost" onClick={() => setCompare([])}>
                Limpiar selección
              </Button>
            )}
          </CardHeader>
          <CardBody className="space-y-4">
            <div className="flex flex-wrap gap-2">
              {properties.map((p) => (
                <label
                  key={p.id}
                  className={`flex min-h-[36px] cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-xs transition-colors ${
                    compare.includes(p.id)
                      ? "border-primary bg-primary-light/60 font-medium text-primary-dark"
                      : "border-border bg-card text-foreground hover:bg-surface-secondary"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={compare.includes(p.id)}
                    onChange={() => toggleCompare(p.id)}
                  />
                  <span>{p.name}</span>
                </label>
              ))}
            </div>

            {compared.length > 0 && (
              <div className="grid gap-4 md:grid-cols-3">
                {compared.map((p) => (
                  <Card key={p.id}>
                    <CardBody className="space-y-2">
                      {p.property_images?.[0] && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={p.property_images[0].url}
                          alt={p.name}
                          className="h-32 w-full rounded-lg object-cover"
                        />
                      )}
                      <h3 className="font-semibold text-primary-dark">{p.name}</h3>
                      <ul className="flex flex-col gap-1 text-sm">
                        <li><span className="text-muted">Precio:</span> ${p.price.toLocaleString("es-CO")}</li>
                        <li><span className="text-muted">Área:</span> {p.area_sqm} m²</li>
                        <li><span className="text-muted">Máx. personas:</span> {p.max_people}</li>
                        <li><span className="text-muted">Tipo:</span> {p.type}</li>
                        <li><span className="text-muted">Ubicación:</span> {p.location}</li>
                      </ul>
                    </CardBody>
                  </Card>
                ))}
              </div>
            )}
          </CardBody>
        </Card>
      )}

      {loading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-64 animate-pulse rounded-xl border border-border bg-surface-secondary" />
          ))}
        </div>
      ) : displayedProperties.length === 0 ? (
        <EmptyState
          title={activeListObj ? `Sin inmuebles en "${activeListObj.name}"` : "No tienes propiedades guardadas"}
          message={
            activeListObj
              ? "Usa los botones de arriba para agregar tus inmuebles favoritos a esta lista."
              : "Guarda tus propiedades favoritas desde el catálogo para compararlas o revisarlas luego."
          }
          action={
            activeListObj ? (
              <Button type="button" variant="secondary" onClick={() => setSelectedList(null)}>
                Ver todos los favoritos
              </Button>
            ) : (
              <Link
                href="/"
                className="inline-flex min-h-[40px] items-center rounded-lg bg-primary-btn px-4 py-2 text-sm font-medium text-white hover:bg-primary-btn-hover"
              >
                Ver catálogo
              </Link>
            )
          }
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {displayedProperties.map((p) => (
            <PropertyCard
              key={p.id}
              property={p}
              saved
              onSavedChange={handleCardSavedChange}
            />
          ))}
        </div>
      )}

      <ConfirmModal
        open={Boolean(deleteListTarget)}
        onClose={() => setDeleteListTarget(null)}
        onConfirm={() => void handleConfirmDeleteList()}
        title="Eliminar lista"
        message={`¿Deseas eliminar la lista "${deleteListTarget?.name || ""}"? Tus inmuebles seguirán guardados en Favoritos.`}
        confirmLabel="Sí, eliminar lista"
        cancelLabel="Cancelar"
        variant="danger"
        loading={deletingList}
      />
    </div>
  );
}
