import {
  useEffect,
  useImperativeHandle,
  useState,
  type ReactNode,
  type Ref,
} from "react"
import { useQuery } from "@tanstack/react-query"
import { ChevronRight } from "lucide-react"
import { Controller, useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { connections, model } from "@/api"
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
import { Label } from "@/shared/ui/label"
import { CertificateField } from "./certificate-field"
import {
  connectionFormSchema,
  type ConnectionFormInput,
  type ConnectionFormValues,
} from "./connection-form-schema"
import {
  looksLikeConnectionUrl,
  looksLikeKeyValueString,
  parseConnectionUrl,
  type UrlNote,
} from "./parse-connection-url"
import { SSLModeSelect, isVerifyMode } from "./ssl-mode-select"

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
  }
}

// The dialogs put the label beside the field, in a four-column grid. The
// stacked layout (the first run) puts it above, so that two fields fit a row.
export type FormLayout = "dialog" | "stacked"

// A label, the field and its error.
function Field({
  id,
  label,
  error,
  layout,
  className,
  children,
}: {
  id: string
  label: string
  error?: string
  layout: FormLayout
  className?: string
  children: ReactNode
}) {
  const message = error && (
    <p id={`${id}-error`} role="alert" className="text-sm text-ps-err">
      {error}
    </p>
  )
  if (layout === "stacked") {
    return (
      <div className={cn("grid content-start gap-1", className)}>
        <Label htmlFor={id}>{label}</Label>
        {children}
        {message}
      </div>
    )
  }
  return (
    <div className={cn("grid grid-cols-4 items-start gap-4", className)}>
      <Label htmlFor={id} className="pt-2.5 text-right">
        {label}
      </Label>
      <div className="col-span-3 grid gap-1">
        {children}
        {message}
      </div>
    </div>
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

// The form of a connection, for both the add and the edit dialog. It checks its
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
  onFilledChange,
  passwordError,
  ref,
}: {
  mode: "add" | "edit"
  // The connection being edited.
  connection?: model.Connection
  submitLabel: string
  pending: boolean
  onSubmit: (connection: model.Connection, password: string) => void
  layout?: FormLayout
  // The stacked layout has a Back button when this is given.
  onBack?: () => void
  // Called with how many of host, user name, password and database are filled
  // (0 to 4): the first run's figure follows it.
  onFilledChange?: (filled: number) => void
  // Shown under the password, for a server that refused it.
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
    focusPassword: () => setFocus("password"),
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
  const [urlNotes, setUrlNotes] = useState<UrlNote[]>([])

  const sslMode = watch("sslMode")
  const sslRootCert = watch("sslRootCert")
  const verify = isVerifyMode(sslMode)
  const remote = host.trim() !== "" && !isLocalHost(host.trim())

  // The Advanced section starts open when its settings are not the defaults,
  // and opens by itself when one of its fields has an error.
  const [advancedOpen, setAdvancedOpen] = useState(
    mode === "edit" && (sslMode !== "" || connection?.savePassword === false),
  )
  const advancedError =
    errors.sslRootCert !== undefined || errors.statementTimeout !== undefined
  useEffect(() => {
    if (advancedError) setAdvancedOpen(true)
  }, [advancedError])

  // Fills the form from a pasted URL. Only what the URL names is set.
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
    setUrlNotes(result.notes)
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

  const submit = handleSubmit((values) => {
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
    })
    onSubmit(saved, values.password)
  })

  const urlField = (
    <Field
      id="url"
      label={text.url}
      error={urlError ?? undefined}
      layout={layout}
    >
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
            <li key={i}>{noteText(note)}</li>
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
        layout={layout}
        className={stacked ? "order-last col-span-2" : undefined}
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
        layout={layout}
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
        layout={layout}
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
        layout={layout}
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
        layout={layout}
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
      <Field
        id="database"
        label={strings.connections.fields.database}
        layout={layout}
      >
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
          className="col-span-3 rounded-md border border-ps-line bg-ps-raise px-3 py-2 text-sm text-ps-warn"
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
      {keychain && (
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 size-4 accent-ps-accent"
            {...register("savePassword")}
          />
          <span>
            {text.savePassword}
            <span className="block text-ps-text2">{text.savePasswordHint}</span>
          </span>
        </label>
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

  // What protects a database, in sight rather than under Advanced.
  const safety = (
    <div className={cn("grid gap-3", stacked && "col-span-2")}>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-0.5 size-4 accent-ps-accent"
          {...register("production")}
        />
        <span>
          {text.production}
          <span className="block text-ps-text2">{text.productionHint}</span>
        </span>
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-0.5 size-4 accent-ps-accent"
          {...register("readOnly")}
        />
        <span>
          {text.readOnly}
          <span className="block text-ps-text2">{text.readOnlyHint}</span>
        </span>
      </label>
    </div>
  )

  if (stacked) {
    // The first run: two columns of fields, the Advanced group above the row of
    // buttons, and the toggle for it in that row.
    return (
      <form onSubmit={submit} noValidate className="grid gap-3">
        {urlField}
        <div className="grid grid-cols-2 gap-3">
          {fields}
          {safety}
        </div>
        <Collapsible open={advancedOpen} onOpenChange={setAdvancedOpen}>
          <CollapsibleContent>
            <div
              id="advanced"
              role="group"
              aria-label={text.advanced}
              className="mb-3 rounded-xl border border-ps-line p-3"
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

  return (
    <form onSubmit={submit} noValidate>
      <div className="grid gap-4 py-4">
        {urlField}
        {fields}
        {safety}

        <Collapsible open={advancedOpen} onOpenChange={setAdvancedOpen}>
          <CollapsibleTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="group -ml-2"
            >
              <ChevronRight
                className={cn(
                  "transition-transform",
                  advancedOpen && "rotate-90",
                )}
              />
              {text.advanced}
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <div className="pt-3">{advanced}</div>
          </CollapsibleContent>
        </Collapsible>
      </div>
      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          {submitLabel}
        </Button>
      </div>
    </form>
  )
}

function noteText(note: UrlNote): string {
  const notes = text.urlNotes
  switch (note.kind) {
    case "allowMapped":
      return notes.allowMapped
    case "unknownSslMode":
      return notes.unknownSslMode(note.value)
    case "rootCertFile":
      return notes.rootCertFile
    case "ignored":
      return notes.ignored(note.names)
  }
}
