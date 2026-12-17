"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";

import { AdminContentActions } from "@/components/admin-content";
import { OfferCard } from "@/components/offers";
import { RequestForm } from "@/components/request-form";
import { TutorReviewsSection } from "@/components/reviews";
import { Avatar, PresenceDot, Rating } from "@/components/tutor-card";
import { Alert, Badge, Button, Modal, Spinner } from "@/components/ui";
import { marketplace } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { FORMAT_LABELS, fmtRub, LEVEL_LABELS } from "@/lib/format";
import { useLoad } from "@/lib/hooks";

/** Публичный профиль репетитора: открывается по ссылке «Поделиться» без регистрации. */
/** Профиль репетитора — на сайте и в кабинете. */
export function TutorPage() {
  const { id } = useParams<{ id: string }>();
  const { status, user } = useAuth();
  const authed = status === "authenticated";
  const tutor = useLoad(() => marketplace.tutor(id, authed), [id, authed]);
  const offers = useLoad(() => marketplace.tutorOffers(id, authed), [id, authed]);
  const [copied, setCopied] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const router = useRouter();

  if (tutor.error) return <Alert>{tutor.error}</Alert>;
  if (!tutor.data) return <Spinner />;
  const t = tutor.data;
  const own = user?.id === t.user_id;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      {t.blocked_reason && (
        <Alert>
          <b>Профиль скрыт администратором.</b> {t.blocked_reason}
        </Alert>
      )}
      {own && !t.published && !t.blocked_reason && (
        <Alert kind="info">
          Профиль скрыт из поиска — так его видите только вы. Включить показ можно в{" "}
          <Link href="/dashboard/profile" className="font-medium underline">
            настройках профиля
          </Link>
          .
        </Alert>
      )}
      <div className="flex flex-wrap items-start gap-5">
        <Avatar userId={t.user_id} url={t.photo_url} name={t.full_name} size={96} />
        <div className="min-w-0 flex-1 space-y-2">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t.full_name}</h1>
          <p>{t.headline}</p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <a href="#reviews" className="hover:underline">
              <Rating rating={t.rating} count={t.reviews_count} />
            </a>
            {t.education_verified && <Badge tone="ok">образование подтверждено</Badge>}
            <PresenceDot presence={t.presence} />
          </div>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {!own &&
          (authed ? (
            <Button onClick={() => setRequesting(true)}>Хочу с вами заниматься</Button>
          ) : (
            <Link href="/login" className="rounded-xl bg-brand px-4 py-2.5 text-sm font-medium text-on-brand hover:bg-brand-strong">
              Хочу с вами заниматься
            </Link>
          ))}
        <Button
          variant="secondary"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(t.share_url);
              setCopied(true);
            } catch {
              window.prompt("Скопируйте ссылку", t.share_url);
            }
          }}
        >
          {copied ? "Ссылка скопирована" : "Поделиться"}
        </Button>
        <AdminContentActions kind="tutor" id={t.user_id} removed={!!t.blocked_reason} onChanged={tutor.reload} />
      </div>

      <section className="grid gap-3 rounded-2xl border border-line bg-surface p-5 text-sm sm:grid-cols-2">
        <p>
          <span className="text-fg-soft">Предметы: </span>
          {t.subjects.map((s) => s.name).join(", ") || "—"}
        </p>
        <p>
          <span className="text-fg-soft">С кем занимается: </span>
          {t.levels.map((l) => LEVEL_LABELS[l]).join(", ") || "—"}
        </p>
        <p>
          <span className="text-fg-soft">Формат: </span>
          {t.formats.map((f) => FORMAT_LABELS[f].toLowerCase()).join(", ") || "—"}
        </p>
        <p>
          <span className="text-fg-soft">Цена: </span>
          {t.price ? `от ${fmtRub(t.price)} за 60 минут` : "по договорённости"}
          <span className="block text-xs text-fg-soft">Итоговую цену предлагает ученик в заявке, договариваетесь в чате.</span>
        </p>
        {t.experience_years !== null && (
          <p>
            <span className="text-fg-soft">Опыт: </span>
            {t.experience_years} лет
          </p>
        )}
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-semibold">О себе</h2>
        <p className="whitespace-pre-line">{t.about || "—"}</p>
      </section>

      {t.education_verified && (
        <section className="space-y-2">
          <h2 className="text-lg font-semibold">Образование</h2>
          {t.education.length ? (
            <ul className="space-y-1.5">
              {t.education.map((e) => (
                <li key={e.id} className="text-sm">
                  <b>{e.title}</b> — {e.institution}, {e.year}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-fg-soft">
              Документы проверены модератором.{" "}
              <Link href="/login" className="text-brand-text hover:underline">
                Войдите
              </Link>
              , чтобы увидеть список.
            </p>
          )}
        </section>
      )}

      {offers.data && offers.data.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">Группы</h2>
          <div className="grid gap-3">
            {offers.data.map((o) => (
              <OfferCard key={o.id} offer={o} showTutor={false} />
            ))}
          </div>
        </section>
      )}

      <Modal open={requesting} onClose={() => setRequesting(false)} title={`Заявка: ${t.full_name}`}>
        {requesting && (
          <RequestForm
            tutorId={t.user_id}
            subjects={t.subjects}
            defaultPrice={t.price}
            onCreated={(r) => router.push(r.responses[0] ? `/dashboard/chats?c=${r.responses[0].id}` : "/dashboard/requests")}
          />
        )}
      </Modal>

      <TutorReviewsSection
        tutorId={t.user_id}
        authed={authed}
        moderator={!!user?.roles.some((r) => r === "moderator" || r === "admin")}
      />
    </div>
  );
}
