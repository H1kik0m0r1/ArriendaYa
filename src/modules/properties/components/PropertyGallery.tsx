"use client";
import { useState } from "react";
import { ChevronLeft, ChevronRight, ImageIcon } from "lucide-react";

export default function PropertyGallery({
  images,
  propertyName,
}: {
  images: string[];
  propertyName: string;
}) {
  const [activeIndex, setActiveIndex] = useState(0);

  if (images.length === 0) {
    return (
      <div className="flex h-64 flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-border bg-card text-sm text-muted sm:h-80">
        <ImageIcon className="h-7 w-7 text-muted/60" aria-hidden="true" />
        <span>Sin fotografías disponibles</span>
      </div>
    );
  }

  const safeIndex = Math.min(activeIndex, images.length - 1);
  const goPrev = () => setActiveIndex((i) => (i - 1 + images.length) % images.length);
  const goNext = () => setActiveIndex((i) => (i + 1) % images.length);

  return (
    <div className="space-y-3">
      <div className="relative overflow-hidden rounded-2xl border border-border bg-surface-secondary">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={images[safeIndex]}
          alt={`${propertyName} — fotografía ${safeIndex + 1} de ${images.length}`}
          className="h-64 w-full object-cover sm:h-[24rem]"
        />
        <span className="absolute bottom-3 right-3 rounded-full bg-black/65 px-3 py-1 text-xs font-medium text-white backdrop-blur-xs">
          {safeIndex + 1} / {images.length}
        </span>
        {images.length > 1 && (
          <>
            <button
              type="button"
              onClick={goPrev}
              aria-label="Fotografía anterior"
              className="absolute left-3 top-1/2 -translate-y-1/2 rounded-full bg-card/90 p-2 text-foreground shadow-md backdrop-blur-xs transition-transform hover:scale-105 hover:bg-card"
            >
              <ChevronLeft className="h-5 w-5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={goNext}
              aria-label="Siguiente fotografía"
              className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full bg-card/90 p-2 text-foreground shadow-md backdrop-blur-xs transition-transform hover:scale-105 hover:bg-card"
            >
              <ChevronRight className="h-5 w-5" aria-hidden="true" />
            </button>
          </>
        )}
      </div>

      {images.length > 1 && (
        <div
          className="grid grid-cols-4 gap-2 sm:grid-cols-6"
          role="group"
          aria-label="Miniaturas de fotografías"
        >
          {images.map((url, idx) => {
            const selected = idx === safeIndex;
            return (
              <button
                key={`${url}-${idx}`}
                type="button"
                onClick={() => setActiveIndex(idx)}
                aria-label={`Ver fotografía ${idx + 1}`}
                aria-pressed={selected}
                className={`overflow-hidden rounded-xl border-2 transition-all ${
                  selected
                    ? "border-primary ring-2 ring-primary/20"
                    : "border-transparent opacity-75 hover:opacity-100"
                }`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={url}
                  alt={`${propertyName} miniatura ${idx + 1}`}
                  loading="lazy"
                  className="h-16 w-full object-cover sm:h-20"
                />
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
