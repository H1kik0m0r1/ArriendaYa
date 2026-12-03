"use client";

import { useState } from "react";
import {
  useWatch,
  type Control,
  type FieldErrors,
  type FieldValues,
  type Path,
  type PathValue,
  type UseFormRegister,
  type UseFormSetValue,
} from "react-hook-form";
import { Plus, Trash2 } from "lucide-react";
import {
  NEARBY_PLACE_CATEGORIES,
  PARKING_TYPES,
  PROPERTY_AGE_CATEGORIES,
  STRATUM_OPTIONS,
} from "@/lib/constants";
import { getNearbyCategoryLabel } from "@/modules/properties/characteristics";
import type { NearbyPlaceCategory, NearbyPlaceItem } from "@/modules/properties/types";
import { Badge } from "@/components/ui/Badge";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import Select from "@/components/ui/Select";

interface Props<T extends FieldValues> {
  register: UseFormRegister<T>;
  control: Control<T>;
  setValue: UseFormSetValue<T>;
  errors: FieldErrors<T>;
  mode?: "all" | "economic-and-specs" | "nearby-only";
}

export default function PropertyCharacteristicsFields<T extends FieldValues>({
  register,
  control,
  setValue,
  errors,
  mode = "all",
}: Props<T>) {
  const path = (key: string) => key as unknown as Path<T>;
  const val = (v: unknown) => v as PathValue<T, Path<T>>;

  const administrationMode = useWatch({ control, name: path("administration_mode") }) as string | undefined;
  const parkingMode = useWatch({ control, name: path("parking_mode") }) as string | undefined;
  const nearbyPlaces = (useWatch({ control, name: path("nearby_places") }) as NearbyPlaceItem[] | undefined) || [];

  const [newCategory, setNewCategory] = useState<NearbyPlaceCategory>("mall");
  const [newName, setNewName] = useState("");
  const [newDistanceValue, setNewDistanceValue] = useState("");
  const [newDistanceUnit, setNewDistanceUnit] = useState<"m" | "km">("m");
  const [placeError, setPlaceError] = useState("");

  const addNearbyPlace = () => {
    setPlaceError("");
    const cleanName = newName.trim();
    if (cleanName.length < 2) {
      setPlaceError("Ingresa el nombre del lugar cercano (mínimo 2 caracteres).");
      return;
    }

    let distNum: number | null = null;
    if (newDistanceValue.trim()) {
      const parsed = Number(newDistanceValue.trim());
      if (!Number.isFinite(parsed) || parsed <= 0) {
        setPlaceError("La distancia aproximada debe ser mayor a 0.");
        return;
      }
      distNum = parsed;
    }

    const nextList: NearbyPlaceItem[] = [
      ...nearbyPlaces,
      {
        category: newCategory,
        name: cleanName,
        distance_value: distNum,
        distance_unit: distNum != null ? newDistanceUnit : null,
      },
    ];
    setValue(path("nearby_places"), val(nextList), { shouldValidate: true, shouldDirty: true });
    setNewName("");
    setNewDistanceValue("");
  };

  const removeNearbyPlace = (idx: number) => {
    setValue(
      path("nearby_places"),
      val(nearbyPlaces.filter((_, i) => i !== idx)),
      { shouldValidate: true, shouldDirty: true }
    );
  };

  const getErrMsg = (field: string): string | undefined => {
    const entry = (errors as Record<string, { message?: unknown } | undefined>)[field];
    return typeof entry?.message === "string" ? entry.message : undefined;
  };

  const showEconomicAndSpecs = mode === "all" || mode === "economic-and-specs";
  const showNearby = mode === "all" || mode === "nearby-only";

  return (
    <div className="space-y-5">
      {showEconomicAndSpecs && (
        <>
          <div className="space-y-3 rounded-xl border border-border bg-surface-secondary/50 p-4">
            <h4 className="text-sm font-semibold text-primary-dark">Administración mensual</h4>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Select
                label="¿Incluye administración en el canon?"
                value={administrationMode || ""}
                onChange={(e) => {
                  const nextVal = e.target.value;
                  setValue(path("administration_mode"), val(nextVal), { shouldValidate: true });
                  if (nextVal !== "false") {
                    setValue(path("administration_fee"), val(""), { shouldValidate: true });
                  }
                }}
                options={[
                  { value: "", label: "No especificado" },
                  { value: "true", label: "Sí, incluida en el canon" },
                  { value: "false", label: "No incluida (pago adicional)" },
                ]}
              />
              {administrationMode === "false" && (
                <Input
                  label="Valor mensual de administración"
                  inputMode="numeric"
                  placeholder="Ej. 250000"
                  error={getErrMsg("administration_fee")}
                  {...register(path("administration_fee"), {
                    onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
                      setValue(path("administration_fee"), val(e.target.value.replace(/\D/g, "")), {
                        shouldValidate: true,
                      });
                    },
                  })}
                />
              )}
            </div>
          </div>

          <div className="space-y-3 rounded-xl border border-border bg-surface-secondary/50 p-4">
            <h4 className="text-sm font-semibold text-primary-dark">Parqueadero</h4>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Select
                label="Disponibilidad"
                value={parkingMode || ""}
                onChange={(e) => {
                  const nextVal = e.target.value;
                  setValue(path("parking_mode"), val(nextVal), { shouldValidate: true });
                  if (nextVal !== "true") {
                    setValue(path("parking"), val(nextVal === "false" ? "0" : ""), { shouldValidate: true });
                    setValue(path("parking_type"), val(""), { shouldValidate: true });
                  } else {
                    setValue(path("parking"), val("1"), { shouldValidate: true });
                  }
                }}
                options={[
                  { value: "", label: "No especificado" },
                  { value: "true", label: "Sí dispone de parqueadero" },
                  { value: "false", label: "No tiene parqueadero" },
                ]}
              />
              {parkingMode === "true" && (
                <>
                  <Input
                    label="Espacios disponibles"
                    inputMode="numeric"
                    placeholder="Ej. 1"
                    error={getErrMsg("parking")}
                    {...register(path("parking"), {
                      onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
                        setValue(path("parking"), val(e.target.value.replace(/\D/g, "")), {
                          shouldValidate: true,
                        });
                      },
                    })}
                  />
                  <Select
                    label="Tipo de parqueadero"
                    options={[
                      { value: "", label: "Sin especificar" },
                      ...PARKING_TYPES.map((p) => ({ value: p.value, label: p.label })),
                    ]}
                    {...register(path("parking_type"))}
                  />
                </>
              )}
            </div>
          </div>

          <div className="space-y-3 rounded-xl border border-border bg-surface-secondary/50 p-4">
            <h4 className="text-sm font-semibold text-primary-dark">
              Estrato y antigüedad (declarados por el propietario)
            </h4>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Select
                label="Estrato socioeconómico"
                error={getErrMsg("stratum")}
                options={[
                  { value: "", label: "No especificado" },
                  ...STRATUM_OPTIONS.map((n) => ({ value: String(n), label: `Estrato ${n}` })),
                ]}
                {...register(path("stratum"))}
              />
              <Select
                label="Clasificación de antigüedad"
                options={[
                  { value: "", label: "No especificado" },
                  ...PROPERTY_AGE_CATEGORIES.map((a) => ({ value: a.value, label: a.label })),
                ]}
                {...register(path("property_age_category"))}
              />
              <Input
                label="Año de construcción (opcional)"
                inputMode="numeric"
                maxLength={4}
                placeholder="Ej. 2018"
                error={getErrMsg("construction_year")}
                {...register(path("construction_year"), {
                  onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
                    setValue(
                      path("construction_year"),
                      val(e.target.value.replace(/\D/g, "").slice(0, 4)),
                      { shouldValidate: true }
                    );
                  },
                })}
              />
              <Input
                label="Años aprox. de antigüedad (opcional)"
                inputMode="numeric"
                maxLength={3}
                placeholder="Ej. 6"
                error={getErrMsg("approximate_age_years")}
                {...register(path("approximate_age_years"), {
                  onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
                    setValue(
                      path("approximate_age_years"),
                      val(e.target.value.replace(/\D/g, "").slice(0, 3)),
                      { shouldValidate: true }
                    );
                  },
                })}
              />
            </div>
          </div>
        </>
      )}

      {showNearby && (
        <div className="space-y-3 rounded-xl border border-border bg-surface-secondary/50 p-4">
          <div>
            <h4 className="text-sm font-semibold text-primary-dark">Cercanía a lugares de interés</h4>
            <p className="text-xs text-muted">
              Registra únicamente lugares que conozcas. La distancia aproximada es opcional.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 sm:items-end">
            <div className="sm:col-span-4">
              <Select
                label="Categoría"
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value as NearbyPlaceCategory)}
                options={NEARBY_PLACE_CATEGORIES.map((c) => ({ value: c.value, label: c.label }))}
              />
            </div>
            <div className="sm:col-span-4">
              <Input
                label="Nombre del lugar"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Ej. Centro Comercial Santafé"
              />
            </div>
            <div className="sm:col-span-2">
              <Input
                label="Distancia"
                type="number"
                min={0.1}
                step="0.1"
                value={newDistanceValue}
                onChange={(e) => setNewDistanceValue(e.target.value)}
                placeholder="Ej. 450"
              />
            </div>
            <div className="sm:col-span-2">
              <Select
                label="Unidad"
                value={newDistanceUnit}
                onChange={(e) => setNewDistanceUnit(e.target.value as "m" | "km")}
                options={[
                  { value: "m", label: "Metros (m)" },
                  { value: "km", label: "Km" },
                ]}
              />
            </div>
          </div>

          {placeError && <p className="text-xs text-red-600 dark:text-red-400">{placeError}</p>}

          <div>
            <Button type="button" size="sm" variant="secondary" onClick={addNearbyPlace}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Agregar lugar cercano</span>
            </Button>
          </div>

          {nearbyPlaces.length > 0 && (
            <ul className="space-y-2 border-t border-border pt-3">
              {nearbyPlaces.map((item, idx) => (
                <li
                  key={`${item.category}-${item.name}-${idx}`}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge color="blue">{getNearbyCategoryLabel(item.category)}</Badge>
                    <span className="font-medium text-foreground">{item.name}</span>
                    {item.distance_value != null && item.distance_unit && (
                      <span className="text-muted">
                        (~{item.distance_value} {item.distance_unit})
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => removeNearbyPlace(idx)}
                    aria-label={`Quitar ${item.name}`}
                    className="inline-flex items-center gap-1 rounded px-2 py-1 text-red-600 hover:bg-red-500/10 dark:text-red-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Quitar</span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          <Input
            label="Nota breve de referencia cercana (opcional)"
            placeholder="Ej. A 3 cuadras de la estación principal"
            {...register(path("nearby_centers"))}
          />
        </div>
      )}
    </div>
  );
}
