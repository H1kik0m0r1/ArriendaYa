"use client";
import { useState } from "react";
import { Calculator } from "lucide-react";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import Input from "@/components/ui/Input";

export default function RentalCalculatorCard() {
  const [calcPrice, setCalcPrice] = useState("");
  const [calcDays, setCalcDays] = useState("");
  const [calcDiscount, setCalcDiscount] = useState("");
  const clampedDiscount = Math.min(100, Math.max(0, Number(calcDiscount) || 0));
  const total =
    (Number(calcPrice) || 0) * (Number(calcDays) || 0) * (1 - clampedDiscount / 100);

  return (
    <Card>
      <CardHeader className="flex items-center gap-2">
        <Calculator className="h-4 w-4 text-primary" aria-hidden="true" />
        <h2 className="font-semibold text-foreground">Calculadora de arrendamiento</h2>
      </CardHeader>
      <CardBody className="space-y-4">
        <div className="grid gap-3 md:grid-cols-3">
          <Input
            label="Tarifa por día"
            placeholder="Ej: 150000"
            inputMode="numeric"
            value={calcPrice}
            onChange={(e) => setCalcPrice(e.target.value.replace(/\D/g, ""))}
          />
          <Input
            label="Cantidad de días"
            placeholder="Ej: 5"
            inputMode="numeric"
            value={calcDays}
            onChange={(e) => setCalcDays(e.target.value.replace(/\D/g, ""))}
          />
          <Input
            label="Descuento %"
            placeholder="Ej: 10"
            inputMode="numeric"
            value={calcDiscount}
            onChange={(e) => setCalcDiscount(e.target.value.replace(/\D/g, ""))}
          />
        </div>
        <div className="flex items-center justify-between rounded-xl border border-primary/20 bg-primary-light/40 px-4 py-3">
          <span className="text-sm font-medium text-muted">Total estimado</span>
          <span className="text-xl font-bold tabular-nums text-primary-dark">
            ${Math.round(total).toLocaleString("es-CO")}
          </span>
        </div>
      </CardBody>
    </Card>
  );
}
