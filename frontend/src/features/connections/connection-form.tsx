import {
  useEffect,
  useImperativeHandle,
  useState,
  type ComponentProps,
  type KeyboardEvent,
  type Ref,
} from "react"
import { flushSync } from "react-dom"
import { useQuery } from "@tanstack/react-query"
import { Controller, useForm, type FieldErrors } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { connections, model, toAppError, type Credentials } from "@/api"
import { cn } from "@/shared/lib/utils"
import { isLocalHost } from "@/shared/lib/is-local-host"
import { queryKeys } from "@/shared/lib/query-keys"
import { strings } from "@/shared/strings"
import { Button } from "@/shared/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/shared/ui/collapsible"
import { Input } from "@/shared/ui/input"
import { CERTIFICATE_BUTTON, CertificateField } from "./certificate-field"
import {
  connectionFormSchema,
  type ConnectionFormInput,
  type ConnectionFormValues,
} from "./connection-form-schema"
import { Field } from "./form-field"
import {
  looksLikeConnectionUrl,
  looksLikeKeyValueString,
  parseConnectionUrl,
  type UrlNote,
} from "./parse-connection-url"
import { useTestSettings } from "./queries"
import { SSLModeSelect, isVerifyMode, sslModeLabel } from "./ssl-mode-select"
import { SSHFields } from "./ssh-fields"
import { sshDefaults, sshSettings } from "./ssh-schema"

const text = strings.connections.form

// Whether this computer has a keychain. It is known at startup and does not
// change, so it is read once.
function useKeychainAvailable(): boolean {
  const { data } = useQuery({
    queryKey: queryKeys.keychain,
    queryFn: () => connections.keychainAvailable(),
    staleTime: Infinity,
    meta: { silent: true },
  })
  return data ?? false
}

function defaultValues(
  mode: "add" | "edit",
  connection: model.Connection | undefined,
): ConnectionFormInput {
  const sslMode = (connection?.sslMode ?? "") as ConnectionFormInput["sslMode"]
  const sslRootCert = connection?.sslRootCert ?? ""
  return {
    name: connection?.name ?? "",
    host: connection?.host ?? "",
    port: String(connection?.port || 5432),
    username: connection?.username ?? "",
    password: "", // never prefilled: on an edit, empty keeps the current one
    database: connection?.database ?? "",
    sslMode,
    sslRootCert,
    // A verify connection saved without a certificate uses the system's roots.
    useSystemRoots: mode === "edit" && isVerifyMode(sslMode) && !sslRootCert,
    savePassword: mode === "add" ? true : (connection?.savePassword ?? false),
    readOnly: connection?.readOnly ?? false,
    production: connection?.production ?? false,
    statementTimeout: connection?.statementTimeout
      ? String(connection.statementTimeout)
      : "",
    ssh: sshDefaults(connection?.ssh),
  }
}

// The tabs of the window. The first run has one page, with the second under
// Advanced.
const formTabs = ["general", "security"] as const
type FormTab = (typeof formTabs)[number]

// The tabs that hold a field with an error.
function tabsWithErrors(errors: FieldErrors<ConnectionFormInput>): FormTab[] {
  const security =
    errors.sslRootCert ?? errors.statementTimeout ?? errors.ssh ?? null
  const general = errors.host ?? errors.port ?? errors.username ?? null
  return formTabs.filter((t) =>
    t === "general" ? general !== null : security !== null,
  )
}

// What a parent can ask of the form.
export interface ConnectionFormHandle {
  // Fills the fields with the sample connection of the design.
  fillExample: () => void
  focusPassword: () => void
}

const EXAMPLE = {
  host: "localhost",
  port: "5432",
  username: "postgres",
  password: "password",
  database: "shop",
  name: "local-dev",
}

// The form of a connection, for the add and edit windows, and for the first run
// (stacked). It checks its
// values with a schema and shows each error next to its field. The wrapper says
// what to do with a valid one.
export function ConnectionForm({
  mode,
  connection,
  submitLabel,
  pending,
  onSubmit,
  layout = "dialog",
  onBack,
  onCancel,
  onFilledChange,
  passwordError,
  ref,
}: {
  mode: "add" | "edit"
  // The connection being edited.
  connection?: model.Connection
  submitLabel: string
  pending: boolean
  onSubmit: (connection: model.Connection, creds: Credentials) => void
  layout?: "dialog" | "stacked"
  // The stacked layout has a Back button when this is given.
  onBack?: () => void
  // The dialog layout has a Cancel button when this is given.
  onCancel?: () => void
  // Called with how many of host, user name, password and database are filled
  // (0 to 4): the first run's figure follows it.
  onFilledChange?: (filled: number) => void
  // Shown under the password: the server refused it, or it has to be typed.
  passwordError?: string
  ref?: Ref<ConnectionFormHandle>
}) {
  const keychain = useKeychainAvailable()
  const form = useForm<ConnectionFormInput, unknown, ConnectionFormValues>({
    resolver: zodResolver(connectionFormSchema),
    defaultValues: defaultValues(mode, connection),
  })
  const {
    register,
    control,
    setValue,
    setFocus,
    watch,
    handleSubmit,
    formState,
  } = form
  const { errors } = formState
  const stacked = layout === "stacked"

  function fillExample() {
    const options = { shouldDirty: true, shouldValidate: true }
    for (const [key, value] of Object.entries(EXAMPLE)) {
      setValue(key as keyof typeof EXAMPLE, value, options)
    }
  }

  useImperativeHandle(ref, () => ({
    fillExample,
    focusPassword: () => {
      // A field of a hidden tab takes no focus.
      if (!stacked) flushSync(() => setTab("general"))
      setFocus("password")
    },
  }))

  const [host, username, password, database] = watch([
    "host",
    "username",
    "password",
    "database",
  ])
  const filled = [host, username, password, database].filter(
    (v) => v.trim() !== "",
  ).length
  useEffect(() => onFilledChange?.(filled), [filled, onFilledChange])

  const [url, setUrl] = useState("")
  const [urlError, setUrlError] = useState<string | null>(null)
  const [urlNotes, setUrlNotes] = useState<string[]>([])
  const [tab, setTab] = useState<FormTab>("general")

  const sslMode = watch("sslMode")
  const sshOn = watch("ssh.enabled")
  const sslRootCert = watch("sslRootCert")
  const verify = isVerifyMode(sslMode)
  const remote = host.trim() !== "" && !isLocalHost(host.trim())

  // The Advanced section starts open when its settings are not the defaults,
  // and opens by itself when one of its fields has an error.
  const [advancedOpen, setAdvancedOpen] = useState(
    stacked &&
      mode === "edit" &&
      (sslMode !== "" ||
        connection?.savePassword === false ||
        connection?.ssh?.enabled === true),
  )
  const advancedError =
    errors.sslRootCert !== undefined ||
    errors.statementTimeout !== undefined ||
    errors.ssh !== undefined
  useEffect(() => {
    if (advancedError) setAdvancedOpen(true)
  }, [advancedError])

  // Fills the form from a pasted URL. Only what the URL names is set, so the SSH
  // settings stay as they are.
  function applyUrl(raw: string): boolean {
    const result = parseConnectionUrl(raw)
    if (!result.ok) {
      setUrlError(text.urlErrors[result.reason])
      setUrlNotes([])
      return false
    }
    const options = { shouldDirty: true, shouldValidate: true }
    const { values } = result
    if (values.host !== undefined) setValue("host", values.host, options)
    if (values.port !== undefined)
      setValue("port", String(values.port), options)
    if (values.username !== undefined)
      setValue("username", values.username, options)
    if (values.password !== undefined)
      setValue("password", values.password, options)
    if (values.database !== undefined)
      setValue("database", values.database, options)
    if (values.sslMode !== undefined)
      setValue("sslMode", values.sslMode, options)
    setUrlError(null)
    const notes = result.notes.map((note) =>
      noteText(note, stacked ? text.advanced : text.tabs.security),
    )
    // The stacked layout opens Advanced instead.
    if (values.sslMode !== undefined && !stacked)
      notes.push(text.urlNotes.sslMode(sslModeLabel(values.sslMode)))
    setUrlNotes(notes)
    if (values.sslMode !== undefined) setAdvancedOpen(true)
    return true
  }

  function onUrlChange(value: string) {
    // The URL leaves the field once it is read, so that the password stays only
    // in the password input.
    if (looksLikeConnectionUrl(value) || looksLikeKeyValueString(value)) {
      if (applyUrl(value)) setUrl("")
      else setUrl(value)
      return
    }
    setUrl(value)
    setUrlError(null)
    setUrlNotes([])
  }

  function read(values: ConnectionFormValues) {
    const { ssh, sshSecret } = sshSettings(values.ssh)
    const verifies = isVerifyMode(values.sslMode)
    const saved = new model.Connection({
      ...(connection ?? {}),
      name: values.name || `${values.database || "postgres"}@${values.host}`,
      type: connection?.type ?? "postgres",
      host: values.host,
      port: values.port,
      username: values.username,
      database: values.database,
      sslMode: values.sslMode,
      // The certificate only matters to the verify modes, and is left out when
      // the system's roots are meant.
      sslRootCert: verifies && !values.useSystemRoots ? values.sslRootCert : "",
      savePassword: keychain && values.savePassword,
      readOnly: values.readOnly,
      production: values.production,
      statementTimeout: values.statementTimeout,
      ssh,
    })
    return {
      connection: saved,
      creds: { password: values.password, sshSecret },
    }
  }

  // An error must be in sight: its tab opens, and react-hook-form then puts the
  // focus on the first field that has one.
  function onInvalid(invalid: FieldErrors<ConnectionFormInput>) {
    const [first] = tabsWithErrors(invalid)
    if (stacked || !first) return
    flushSync(() => setTab(first))
    if (first === "security" && invalid.sslRootCert)
      document.getElementById(CERTIFICATE_BUTTON)?.focus()
  }

  const submit = handleSubmit((values) => {
    const { connection: saved, creds } = read(values)
    onSubmit(saved, creds)
  }, onInvalid)

  const test = useTestSettings()
  const startTest = handleSubmit(
    (values) => test.mutate(read(values)),
    onInvalid,
  )
  // The result is about what was tested: a change takes it away.
  const { reset: forgetTest } = test
  useEffect(() => {
    const { unsubscribe } = watch(() => forgetTest())
    return unsubscribe
  }, [watch, forgetTest])

  const urlField = (
    <Field id="url" label={text.url} error={urlError ?? undefined}>
      <Input
        id="url"
        value={url}
        onChange={(e) => onUrlChange(e.target.value)}
        placeholder={text.urlPlaceholder}
        autoComplete="off"
        spellCheck={false}
        aria-invalid={urlError !== null}
        aria-describedby={urlError ? "url-error" : "url-hint"}
      />
      {!urlError && (
        <p id="url-hint" className="text-sm text-ps-text2">
          {text.urlHint}
        </p>
      )}
      {urlNotes.length > 0 && (
        <ul className="grid gap-1 text-sm text-ps-text2">
          {urlNotes.map((note, i) => (
            <li key={i}>{note}</li>
          ))}
        </ul>
      )}
    </Field>
  )

  // Host, port, user name, password and database; the name comes last in the
  // stacked layout, where it is optional and rarely used.
  const fields = (
    <>
      <Field
        id="name"
        label={strings.connections.fields.name}
        className={cn("col-span-2", stacked && "order-last")}
      >
        <Input
          id="name"
          placeholder={text.namePlaceholder}
          {...register("name")}
        />
      </Field>
      <Field
        id="host"
        label={strings.connections.fields.host}
        error={errors.host?.message}
      >
        <Input
          id="host"
          autoComplete="off"
          aria-invalid={errors.host !== undefined}
          {...register("host", {
            // A URL pasted into the host field is read like one pasted above.
            onChange: (e) => {
              const value: string = e.target.value
              if (looksLikeConnectionUrl(value)) applyUrl(value)
            },
          })}
        />
      </Field>
      <Field
        id="port"
        label={strings.connections.fields.port}
        error={errors.port?.message}
      >
        <Input
          id="port"
          inputMode="numeric"
          aria-invalid={errors.port !== undefined}
          {...register("port")}
        />
      </Field>
      <Field
        id="username"
        label={strings.connections.fields.username}
        error={errors.username?.message}
      >
        <Input
          id="username"
          autoComplete="off"
          aria-invalid={errors.username !== undefined}
          {...register("username")}
        />
      </Field>
      <Field
        id="password"
        label={strings.connections.fields.password}
        error={passwordError}
      >
        <Input
          id="password"
          type="password"
          autoComplete="new-password"
          aria-invalid={passwordError !== undefined}
          placeholder={
            mode === "edit"
              ? strings.connections.placeholders.passwordUnchanged
              : undefined
          }
          {...register("password")}
        />
      </Field>
      <Field id="database" label={strings.connections.fields.database}>
        <Input
          id="database"
          placeholder={strings.connections.placeholders.database}
          {...register("database")}
        />
      </Field>
    </>
  )

  const advanced = (
    <div className="grid gap-4">
      <Controller
        control={control}
        name="sslMode"
        render={({ field }) => (
          <SSLModeSelect value={field.value} onChange={field.onChange} />
        )}
      />
      {remote && (sslMode === "disable" || sslMode === "require") && (
        <p
          role="status"
          className="rounded-md border border-ps-line bg-ps-raise px-3 py-2 text-sm text-ps-warn"
        >
          {text.remoteWarning}
        </p>
      )}
      {remote && sslMode === "" && (
        <p role="status" className="text-sm text-ps-text2">
          {text.autoHint}
        </p>
      )}
      {verify && (
        <Controller
          control={control}
          name="useSystemRoots"
          render={({ field: systemRoots }) => (
            <CertificateField
              value={sslRootCert}
              onChange={(pem) =>
                setValue("sslRootCert", pem, {
                  shouldDirty: true,
                  shouldValidate: true,
                })
              }
              useSystemRoots={systemRoots.value}
              onUseSystemRootsChange={(use) => {
                systemRoots.onChange(use)
                setValue("sslRootCert", sslRootCert, {
                  shouldValidate: true,
                })
              }}
              error={errors.sslRootCert?.message}
            />
          )}
        />
      )}
      <SSHFields form={form} saved={connection?.ssh} />
      {keychain && (
        <Check
          label={text.savePassword}
          hint={
            sshOn
              ? `${text.savePasswordHint} ${strings.connections.ssh.savedToo}`
              : text.savePasswordHint
          }
          {...register("savePassword")}
        />
      )}
      <label className="flex items-center gap-2 text-sm">
        <span>{text.statementTimeout}</span>
        <input
          inputMode="numeric"
          className="w-20 rounded-md border border-ps-line bg-transparent px-2 py-1"
          aria-invalid={errors.statementTimeout !== undefined}
          {...register("statementTimeout")}
        />
      </label>
      <p
        className={
          errors.statementTimeout
            ? "text-sm text-ps-err"
            : "text-sm text-ps-text2"
        }
      >
        {errors.statementTimeout?.message ?? text.statementTimeoutHint}
      </p>
    </div>
  )

  const production = (
    <Check
      hint={text.productionHint}
      label={text.production}
      {...register("production")}
    />
  )
  const readOnly = (
    <Check
      hint={text.readOnlyHint}
      label={text.readOnly}
      {...register("readOnly")}
    />
  )

  if (stacked) {
    // The first run: two columns of fields, the Advanced group above the row of
    // buttons, and the toggle for it in that row.
    return (
      <form onSubmit={submit} noValidate className="grid gap-3">
        {urlField}
        <div className="grid grid-cols-2 gap-x-4 gap-y-3">
          {fields}
          <div className="col-span-2 grid gap-3">
            {production}
            {readOnly}
          </div>
        </div>
        <Collapsible open={advancedOpen} onOpenChange={setAdvancedOpen}>
          <CollapsibleContent>
            <div
              id="advanced"
              role="group"
              aria-label={text.advanced}
              className="mb-3 rounded-lg border border-ps-line p-4"
            >
              {advanced}
            </div>
          </CollapsibleContent>
          <p className="mb-3 text-xs text-ps-muted">{text.stackedHint}</p>
          <div className="flex flex-wrap items-center gap-2">
            {onBack && (
              <Button type="button" variant="ghost" onClick={onBack}>
                {text.back}
              </Button>
            )}
            <CollapsibleTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                aria-controls="advanced"
                aria-expanded={advancedOpen}
              >
                {advancedOpen ? text.hideAdvanced : text.advanced}
              </Button>
            </CollapsibleTrigger>
            <Button type="button" variant="ghost" onClick={fillExample}>
              {text.fillExample}
            </Button>
            <Button type="submit" disabled={pending} className="ml-auto">
              {submitLabel}
              <kbd className="rounded border border-current px-1 font-mono text-xs">
                ↵
              </kbd>
            </Button>
          </div>
        </Collapsible>
      </form>
    )
  }

  const failed = tabsWithErrors(errors)
  // The arrows move between the tabs, as in any list of tabs.
  const onTabKey = (e: KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return
    e.preventDefault()
    const next = tab === "general" ? "security" : "general"
    setTab(next)
    document.getElementById(`form-tab-${next}`)?.focus()
  }
  const panel = (name: FormTab) => ({
    role: "tabpanel",
    id: `form-panel-${name}`,
    "aria-labelledby": `form-tab-${name}`,
    // Both stay, with what was typed in them.
    hidden: tab !== name,
  })

  return (
    <form onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 pt-1 pb-5">
        {urlField}
        <div
          role="tablist"
          aria-label={text.tabsLabel}
          onKeyDown={onTabKey}
          className="inline-flex flex-none gap-0.5 self-start rounded-md border border-ps-line p-0.5"
        >
          {formTabs.map((name) => (
            <button
              key={name}
              type="button"
              role="tab"
              id={`form-tab-${name}`}
              aria-selected={tab === name}
              aria-controls={`form-panel-${name}`}
              tabIndex={tab === name ? 0 : -1}
              onClick={() => setTab(name)}
              className="flex h-6.5 items-center gap-1.5 rounded-sm px-3 text-sm text-ps-text2 outline-none transition-colors hover:text-ps-text focus-visible:ring-2 focus-visible:ring-ps-link aria-selected:bg-ps-raise aria-selected:text-ps-text"
            >
              {text.tabs[name]}
              {failed.includes(name) && (
                <>
                  <i aria-hidden className="size-1.5 rounded-full bg-ps-err" />
                  <span className="sr-only">, {text.hasErrors}</span>
                </>
              )}
            </button>
          ))}
        </div>
        <div {...panel("general")} className="grid gap-4">
          <div className="grid grid-cols-2 gap-x-4 gap-y-3">{fields}</div>
          {production}
        </div>
        <div {...panel("security")} className="grid gap-4">
          {advanced}
          {readOnly}
        </div>
      </div>
      <div
        role="status"
        className="max-h-24 flex-none overflow-y-auto px-6 text-sm break-words not-empty:border-t not-empty:border-ps-line not-empty:py-2"
      >
        {test.isPending && (
          <p className="text-ps-text2">{strings.connections.manage.testing}</p>
        )}
        {test.isSuccess && (
          <p className="text-ps-ok">{strings.connections.manage.works}</p>
        )}
        {test.isError && (
          <p className="text-ps-err">{toAppError(test.error).message}</p>
        )}
      </div>
      <div className="flex flex-none items-center gap-2 border-t border-ps-line bg-ps-side px-6 py-3">
        <Button
          type="button"
          variant="outline"
          className="mr-auto"
          disabled={test.isPending || pending}
          onClick={() => void startTest()}
        >
          {text.test}
        </Button>
        {onCancel && (
          <Button type="button" variant="ghost" onClick={onCancel}>
            {text.cancel}
          </Button>
        )}
        <Button type="submit" disabled={pending}>
          {submitLabel}
        </Button>
      </div>
    </form>
  )
}

// A checkbox with a line under its label.
function Check({
  label,
  hint,
  ...input
}: { label: string; hint: string } & ComponentProps<"input">) {
  return (
    <label className="flex items-start gap-2 text-sm">
      <input
        type="checkbox"
        className="mt-0.5 size-4 flex-none accent-ps-accent"
        {...input}
      />
      <span>
        {label}
        <span className="block text-ps-text2">{hint}</span>
      </span>
    </label>
  )
}

function noteText(note: UrlNote, section: string): string {
  const notes = text.urlNotes
  switch (note.kind) {
    case "allowMapped":
      return notes.allowMapped
    case "unknownSslMode":
      return notes.unknownSslMode(note.value)
    case "rootCertFile":
      return notes.rootCertFile(section)
    case "ignored":
      return notes.ignored(note.names)
  }
}
