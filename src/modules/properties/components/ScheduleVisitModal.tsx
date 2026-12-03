"use client";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { getBogotaTodayIso } from "@/lib/date/bogota";
import { scheduleVisitSchema, type ScheduleVisitValues } from "@/modules/visits/schemas";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import { Modal } from "@/components/ui/Modal";

export default function ScheduleVisitModal({
  open,
  onClose,
  onSubmitVisit,
}: {
  open: boolean;
  onClose: () => void;
  onSubmitVisit: (values: ScheduleVisitValues) => Promise<boolean>;
}) {
  const {
    register,
    handleSubmit,
    reset,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<ScheduleVisitValues>({
    resolver: zodResolver(scheduleVisitSchema),
    mode: "onTouched",
    defaultValues: { name: "", phone: "", date: "" },
  });

  const nameField = register("name");
  const phoneField = register("phone");

  const handleFormSubmit = async (values: ScheduleVisitValues) => {
    const ok = await onSubmitVisit(values);
    if (ok) {
      reset({ name: "", phone: "", date: "" });
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Agendar visita">
      <form onSubmit={handleSubmit(handleFormSubmit)} className="flex flex-col gap-3.5" noValidate>
        <Input
          label="Tu nombre"
          required
          error={errors.name?.message}
          {...nameField}
          onChange={(e) => {
            const clean = e.target.value.replace(/[^A-Za-zÁÉÍÓÚáéíóúÑñ\s]/g, "");
            setValue("name", clean, { shouldValidate: true });
          }}
        />
        <Input
          label="Tu celular"
          maxLength={10}
          required
          error={errors.phone?.message}
          {...phoneField}
          onChange={(e) => {
            const clean = e.target.value.replace(/\D/g, "").slice(0, 10);
            setValue("phone", clean, { shouldValidate: true });
          }}
        />
        <Input
          label="Fecha de visita"
          type="date"
          required
          min={getBogotaTodayIso()}
          error={errors.date?.message}
          {...register("date")}
        />
        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" loading={isSubmitting}>
            Confirmar visita
          </Button>
        </div>
      </form>
    </Modal>
  );
}
