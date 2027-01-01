import { Controller, type UseFormReturn } from "react-hook-form"
import type { model } from "@/api"
import { strings } from "@/shared/strings"
import { Input } from "@/shared/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/shared/ui/select"
import type {
  ConnectionFormInput,
  ConnectionFormValues,
} from "./connection-form-schema"
import { Field, type FormLayout } from "./form-field"
import { keepsSecret, sshAuthSchema } from "./ssh-schema"

const text = strings.connections.ssh

// The SSH tunnel, under Advanced: a checkbox, and its fields once it is on.
export function SSHFields({
  form,
  saved,
  layout,
}: {
  form: UseFormReturn<ConnectionFormInput, unknown, ConnectionFormValues>
  // The SSH settings of the connection being edited.
  saved?: model.SSH
  layout: FormLayout
}) {
  const { register, control, setValue, watch, formState } = form
  const errors = formState.errors.ssh
  const values = watch("ssh")
  const { enabled, auth } = values
  const kept = keepsSecret(saved, values)

  return (
    <>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-0.5 size-4 flex-none accent-ps-accent"
          {...register("ssh.enabled")}
        />
        <span>
          {text.enabled}
          <span className="block text-ps-text2">{text.enabledHint}</span>
        </span>
      </label>
      {enabled && (
        <>
          <Field
            id="ssh-host"
            label={text.host}
            error={errors?.host?.message}
            layout={layout}
          >
            <Input
              id="ssh-host"
              autoComplete="off"
              spellCheck={false}
              aria-invalid={errors?.host !== undefined}
              {...register("ssh.host")}
            />
          </Field>
          <Field
            id="ssh-port"
            label={text.port}
            error={errors?.port?.message}
            layout={layout}
          >
            <Input
              id="ssh-port"
              inputMode="numeric"
              aria-invalid={errors?.port !== undefined}
              {...register("ssh.port")}
            />
          </Field>
          <Field
            id="ssh-user"
            label={text.user}
            error={errors?.user?.message}
            layout={layout}
          >
            <Input
              id="ssh-user"
              autoComplete="off"
              spellCheck={false}
              aria-invalid={errors?.user !== undefined}
              {...register("ssh.user")}
            />
          </Field>
          <Field id="ssh-auth" label={text.auth} layout={layout}>
            <Controller
              control={control}
              name="ssh.auth"
              render={({ field }) => (
                <Select
                  value={field.value}
                  onValueChange={(value) => {
                    field.onChange(value)
                    // A passphrase must not be sent as a password.
                    setValue("ssh.secret", "")
                  }}
                >
                  <SelectTrigger id="ssh-auth">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {sshAuthSchema.options.map((option) => (
                      <SelectItem key={option} value={option}>
                        {text.auths[option]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
            {auth === "agent" && (
              <p className="text-sm text-ps-text2">{text.agentHint}</p>
            )}
          </Field>
          {auth === "key" && (
            <Field
              id="ssh-key"
              label={text.keyPath}
              error={errors?.keyPath?.message}
              layout={layout}
            >
              <Input
                id="ssh-key"
                autoComplete="off"
                spellCheck={false}
                placeholder={text.keyPathPlaceholder}
                aria-invalid={errors?.keyPath !== undefined}
                {...register("ssh.keyPath")}
              />
            </Field>
          )}
          {auth !== "agent" && (
            <Field
              id="ssh-secret"
              label={auth === "key" ? text.passphrase : text.password}
              layout={layout}
            >
              <Input
                id="ssh-secret"
                type="password"
                autoComplete="new-password"
                aria-describedby="ssh-secret-hint"
                placeholder={
                  kept
                    ? strings.connections.placeholders.passwordUnchanged
                    : undefined
                }
                {...register("ssh.secret")}
              />
              <p id="ssh-secret-hint" className="text-sm text-ps-text2">
                {saved?.enabled && saved.auth !== "agent" && !kept
                  ? text.enterAgain
                  : auth === "key" && !kept
                    ? text.passphraseHint
                    : null}
              </p>
            </Field>
          )}
        </>
      )}
    </>
  )
}
