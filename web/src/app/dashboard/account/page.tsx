"use client";

import { AiConsentPanel } from "@/components/ai-consent";
import { AdvertisingSettings } from "@/components/rsya";

import { PersonAvatar } from "@/components/person-avatar";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { AvatarUploadButton } from "@/components/avatar-cropper";
import { ClaudeConnect } from "@/components/claude-connect";
import { NameFields, nameOf, sameName } from "@/components/name-fields";
import { Alert, Badge, Button, CodeStep, Field, Select, Spinner } from "@/components/ui";
import { identity, uploadFile, type UserInfo } from "@/lib/api";
import { ROLE_LABELS, useAuth } from "@/lib/auth";
import { errorText, useLoad } from "@/lib/hooks";
import { zonesWith } from "@/lib/timezones";


/** Личный кабинет: фото, имя и часовой пояс, email, пароль, вход с кодом. Есть у всех ролей. */
export default function AccountPage() {
  const { user, setUser } = useAuth();
  const router = useRouter();
  useEffect(() => {
    // Старые закладки на разделы Plus.
    function forward() {
      const tab = location.hash.slice(1);
      if (["themes", "personalization", "pet", "effects"].includes(tab)) {
        router.replace(`/dashboard/plus?tab=${tab}`);
      }
    }
    forward();
    window.addEventListener("hashchange", forward);
    return () => window.removeEventListener("hashchange", forward);
  }, [router]);
  if (!user) return <Spinner />;
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Личный кабинет</h1>
        <p className="mt-1 text-sm text-fg-soft">{user.roles.map((r) => ROLE_LABELS[r] ?? r).join(", ")}</p>
      </div>
      {user.managed && (
        <Alert kind="info">
          Логин и пароль вам выдал педагог. Добавьте email — сможете сами восстановить пароль, а вход станет защищён кодом.
        </Alert>
      )}
      <AvatarBlock user={user} onChanged={setUser} />
      <ProfileBlock key={`${user.full_name}|${user.timezone}`} user={user} onChanged={setUser} />
      <div id="email" className="scroll-mt-20"><EmailBlock user={user} onChanged={setUser} /></div>
      <div id="security" className="scroll-mt-20"><TwoFactorBlock user={user} onChanged={setUser} /></div>
      <PasswordBlock />
      {user.roles.includes("student") && <AiConsentPanel />}
      <AdvertisingSettings />
      {user.roles.some((r) => r === "teacher" || r === "moderator" || r === "admin") && <ClaudeConnect />}
    </div>
  );
}

function Block({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3 rounded-2xl border border-line bg-surface p-5">
      <div>
        <h2 className="font-semibold">{title}</h2>
        {hint && <p className="text-sm text-fg-soft">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

function useAction() {
  const [error, setError] = useState<string>();
  const [info, setInfo] = useState<string>();
  const [busy, setBusy] = useState(false);
  async function run(action: () => Promise<string | void>) {
    setBusy(true);
    setError(undefined);
    setInfo(undefined);
    try {
      const message = await action();
      if (message) setInfo(message);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  const feedback = error ? <Alert>{error}</Alert> : info ? <Alert kind="success">{info}</Alert> : null;
  return { run, busy, feedback };
}

function AvatarBlock({ user, onChanged }: { user: UserInfo; onChanged: (u: UserInfo) => void }) {
  const { run, busy, feedback } = useAction();
  return (
    <Block
      title="Фото профиля"
      hint={
        user.roles.includes("teacher")
          ? "Видно в шапке кабинета и в профиле репетитора. После выбора можно выбрать кадр и масштаб."
          : "Видно в шапке кабинета. После выбора можно выбрать кадр и масштаб."
      }
    >
      {feedback}
      <div className="flex flex-wrap items-center gap-4">
        <PersonAvatar userId={user.id} name={user.full_name} url={user.avatar_url} size={80} />
        <AvatarUploadButton
          label={busy ? "Загружаем…" : user.avatar_url ? "Заменить фото" : "Загрузить фото"}
          disabled={busy}
          onCropped={(file) =>
            void run(async () => {
              const up = await uploadFile(file, "avatar");
              onChanged(await identity.setAvatar(up.id));
              return "Фото обновлено";
            })
          }
        />
        {user.avatar_url && (
          <button
            type="button"
            className="text-sm text-fg-soft hover:text-danger"
            disabled={busy}
            onClick={() => run(async () => onChanged(await identity.setAvatar(null)))}
          >
            Убрать фото
          </button>
        )}
      </div>
    </Block>
  );
}

function ProfileBlock({ user, onChanged }: { user: UserInfo; onChanged: (u: UserInfo) => void }) {
  const lock = useLoad(() => user.roles.includes("student") ? identity.nameLocked() : Promise.resolve(false), [user.id]);
  const [name, setName] = useState(() => nameOf(user));
  const [tz, setTz] = useState(user.timezone);
  const { run, busy, feedback } = useAction();
  const zones = zonesWith(user.timezone);
  return (
    <Block title="Данные">
      {feedback}
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            onChanged(await identity.updateMe({ name, timezone: tz }));
            return "Сохранено";
          });
        }}
      >
        <fieldset disabled={!!lock.data} className="disabled:opacity-70">
          <NameFields value={name} onChange={setName} />
        </fieldset>
        {lock.data && <p className="text-xs text-fg-soft">Педагог ограничил изменение ФИО в классе.</p>}
        <div className="grid gap-3 sm:grid-cols-2">
          <Select label="Часовой пояс" value={tz} onChange={(e) => setTz(e.target.value)}>
            {zones.map(([z, title]) => (
              <option key={z} value={z}>
                {title}
              </option>
            ))}
          </Select>
        </div>
        {user.login && (
          <p className="text-sm text-fg-soft">
            Логин для входа: <b className="text-fg">{user.login}</b>
          </p>
        )}
        <Button type="submit" variant="secondary" loading={busy} disabled={sameName(name, user) && tz === user.timezone}>
          Сохранить
        </Button>
      </form>
    </Block>
  );
}

function EmailBlock({ user, onChanged }: { user: UserInfo; onChanged: (u: UserInfo) => void }) {
  const [editing, setEditing] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [challenge, setChallenge] = useState<{
    challenge_id: string;
    destination: string;
  } | null>(null);
  const { run, busy, feedback } = useAction();
  const [codeError, setCodeError] = useState<string>();

  return (
    <Block title="Email" hint="На этот адрес приходят коды для входа и восстановления пароля. При первом подтверждении включится вход с кодом.">
      {feedback}
      <p className="flex flex-wrap items-center gap-2">
        {user.email ? <b>{user.email}</b> : <span className="text-fg-soft">не указан</span>}
        {user.email && (user.email_verified ? <Badge tone="ok">подтверждён</Badge> : <Badge>не подтверждён</Badge>)}
        {user.email_codes === false && <Badge>смена email — скоро</Badge>}
        {!editing && !challenge && user.email_codes !== false && user.email && !user.email_verified && (
          // Зарегистрировался, пока почты не было, — подтвердить тот же адрес кодом.
          <Button
            variant="ghost"
            className="h-8"
            onClick={() => {
              setEmail(user.email ?? "");
              setEditing(true);
            }}
          >
            Подтвердить
          </Button>
        )}
        {!editing && !challenge && user.email_codes !== false && (
          <Button variant="ghost" className="h-8" onClick={() => setEditing(true)}>
            {user.email ? "Изменить" : "Добавить email"}
          </Button>
        )}
      </p>
      {challenge ? (
        <CodeStep
          destination={challenge.destination}
          title={user.email_verified ? "Подтвердите новый email" : "Подтвердите адрес для входа с кодом"}
          submitLabel="Подтвердить"
          error={codeError}
          loading={busy}
          onSubmit={(code) =>
            run(async () => {
              setCodeError(undefined);
              try {
                onChanged(await identity.confirmEmail(challenge.challenge_id, code));
              } catch (e) {
                setCodeError(errorText(e));
                return;
              }
              setChallenge(null);
              setEditing(false);
              setEmail("");
              setPassword("");
              return user.email_verified ? "Email изменён" : "Адрес подтверждён. Вход с кодом включён";
            })
          }
          onResend={async () => {
            await identity.resendCode(challenge.challenge_id);
            setCodeError(undefined);
          }}
        />
      ) : (
        editing && (
          <form
            className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                setChallenge(await identity.changeEmail(email, password));
                setPassword("");
              });
            }}
          >
            <Field label="Новый email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
            <Field
              label="Текущий пароль"
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <div className="flex gap-2">
              <Button type="submit" loading={busy}>
                Получить код
              </Button>
              <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
                Отмена
              </Button>
            </div>
          </form>
        )
      )}
    </Block>
  );
}

function PasswordBlock() {
  const [form, setForm] = useState({ current: "", next: "", repeat: "" });
  const { run, busy, feedback } = useAction();
  const mismatch = form.repeat.length > 0 && form.next !== form.repeat;
  return (
    <Block title="Пароль" hint="После смены пароля на других устройствах нужно будет войти заново.">
      {feedback}
      <form
        className="grid gap-3 sm:grid-cols-3"
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            await identity.changePassword(form.current, form.next);
            setForm({ current: "", next: "", repeat: "" });
            return "Пароль изменён";
          });
        }}
      >
        <Field
          label="Текущий пароль"
          type="password"
          required
          autoComplete="current-password"
          value={form.current}
          onChange={(e) => setForm({ ...form, current: e.target.value })}
        />
        <Field
          label="Новый пароль"
          type="password"
          required
          minLength={8}
          autoComplete="new-password"
          hint="Не короче 8 символов"
          value={form.next}
          onChange={(e) => setForm({ ...form, next: e.target.value })}
        />
        <Field
          label="Повторите"
          type="password"
          required
          autoComplete="new-password"
          error={mismatch ? "Пароли не совпадают" : undefined}
          value={form.repeat}
          onChange={(e) => setForm({ ...form, repeat: e.target.value })}
        />
        <div className="sm:col-span-3">
          <Button type="submit" variant="secondary" loading={busy} disabled={mismatch || !form.next}>
            Сменить пароль
          </Button>
        </div>
      </form>
    </Block>
  );
}

function TwoFactorBlock({ user, onChanged }: { user: UserInfo; onChanged: (u: UserInfo) => void }) {
  const enabled = user.two_factor_method !== null;
  const [password, setPassword] = useState("");
  const [asking, setAsking] = useState(false);
  const { run, busy, feedback } = useAction();
  const canEnable = !!user.email && !!user.email_verified;
  const locked = user.two_factor_required;

  return (
    <Block
      title="Двухфакторная защита"
      hint="После пароля понадобится одноразовый код из письма."
    >
      {feedback}
      {user.email_codes === false ? (
        // Почтового сервера пока нет (решение №29): коды не отправляются, вход — по паролю.
        <p className="flex flex-wrap items-center gap-2 text-sm text-fg-soft">
          <Badge tone="brand">скоро</Badge> Вход с кодом из письма появится, когда заработает почта. Пока вход — по паролю.
        </p>
      ) : (
      <p className="flex flex-wrap items-center gap-2">
        Вход с кодом {locked ? <Badge tone="brand">обязателен</Badge> : enabled ? <Badge tone="ok">включён</Badge> : <Badge tone="warn">выключен</Badge>}
      </p>
      )}
      {user.email_codes === false ? null : locked ? (
        <p className="text-sm text-fg-soft">
          {!user.email ? "Для входа нужен email. Добавьте адрес выше." : !user.email_verified
            ? "При следующем входе код придёт на указанный выше адрес. Проверьте, что у вас есть доступ к почте."
            : "Администраторы и модераторы не могут отключить вход с кодом."}
        </p>
      ) : !enabled && !canEnable ? (
        <p className="text-sm text-fg-soft"><a className="text-brand-text underline" href="#email">Подтвердить email и включить защиту</a></p>
      ) : asking ? (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              onChanged(await identity.setTwoFactor(!enabled, password));
              setPassword("");
              setAsking(false);
              return enabled ? "Вход с кодом выключен" : "Вход с кодом включён";
            });
          }}
        >
          <div className="min-w-60">
            <Field
              label="Подтвердите паролем"
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          <Button type="submit" loading={busy} variant={enabled ? "secondary" : "primary"}>
            {enabled ? "Выключить" : "Включить"}
          </Button>
          <Button type="button" variant="ghost" onClick={() => { setPassword(""); setAsking(false); }}>
            Отмена
          </Button>
        </form>
      ) : (
        <div className="space-y-2">
          <Button variant={enabled ? "secondary" : "primary"} onClick={() => setAsking(true)}>
            {enabled ? "Выключить вход с кодом" : "Включить вход с кодом"}
          </Button>
          {enabled && <p className="text-xs text-fg-soft">Без кода войти сможет любой, кто узнает ваш пароль.</p>}
        </div>
      )}
    </Block>
  );
}
