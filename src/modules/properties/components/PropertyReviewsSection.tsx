"use client";
import { useState } from "react";
import { Star } from "lucide-react";
import Alert from "@/components/ui/Alert";
import Button from "@/components/ui/Button";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import Textarea from "@/components/ui/Textarea";

export interface LiveReview {
  id: string;
  author_name: string;
  rating: number;
  comment: string;
  created_at: string;
}

export default function PropertyReviewsSection({
  reviews,
  averageRating,
  canReview,
  alreadyReviewed,
  onSubmitReview,
}: {
  reviews: LiveReview[];
  averageRating: number | null;
  canReview: boolean;
  alreadyReviewed: boolean;
  onSubmitReview: (rating: number, comment: string) => Promise<boolean>;
}) {
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState("");
  const [submitting, setSubmitting] = useState(false);

  if (reviews.length === 0 && !canReview && !alreadyReviewed) {
    return null;
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const ok = await onSubmitReview(rating, comment);
      if (ok) setComment("");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold text-foreground">Opiniones de inquilinos</h2>
        {averageRating !== null && (
          <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/70 dark:text-amber-200">
            <Star className="h-3.5 w-3.5 fill-amber-500 text-amber-500" aria-hidden="true" />
            <span>
              {averageRating} ({reviews.length})
            </span>
          </span>
        )}
      </CardHeader>
      <CardBody className="space-y-4">
        {reviews.length === 0 ? (
          <p className="text-sm text-muted">Aún no hay reseñas publicadas para este inmueble.</p>
        ) : (
          <ul className="divide-y divide-border">
            {reviews.map((r) => (
              <li key={r.id} className="space-y-1 py-3 first:pt-0 last:pb-0">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-medium text-foreground">{r.author_name}</p>
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-300">
                    <Star className="h-3.5 w-3.5 fill-amber-500 text-amber-500" aria-hidden="true" />
                    <span>{r.rating} / 5</span>
                  </span>
                </div>
                <p className="text-sm text-muted">{r.comment}</p>
                {r.created_at && (
                  <p className="text-[11px] text-muted">
                    {new Date(r.created_at).toLocaleDateString("es-CO")}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}

        {alreadyReviewed && (
          <Alert variant="info">Ya publicaste una reseña para este inmueble.</Alert>
        )}

        {canReview && !alreadyReviewed && (
          <form onSubmit={handleSubmit} className="space-y-3 border-t border-border pt-4">
            <h3 className="text-sm font-semibold text-foreground">Escribir reseña</h3>
            <div className="flex items-center gap-1.5" role="radiogroup" aria-label="Calificación en estrellas">
              <span className="mr-2 text-xs text-muted">Calificación:</span>
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setRating(n)}
                  aria-label={`${n} estrellas`}
                  aria-pressed={n === rating}
                  className="rounded-lg p-1 hover:bg-surface-secondary"
                >
                  <Star
                    className={`h-5 w-5 ${
                      n <= rating ? "fill-amber-500 text-amber-500" : "text-muted/40"
                    }`}
                  />
                </button>
              ))}
            </div>
            <Textarea
              label="Tu experiencia en este inmueble"
              rows={3}
              maxLength={1000}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder="Cuéntanos cómo fue el proceso de arriendo y la experiencia con el inmueble..."
            />
            <Button type="submit" size="sm" loading={submitting}>
              Publicar reseña
            </Button>
          </form>
        )}
      </CardBody>
    </Card>
  );
}
