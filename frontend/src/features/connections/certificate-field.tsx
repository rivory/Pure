import { useQuery } from "@tanstack/react-query"
import { connections, toAppError } from "@/api"
import { queryKeys } from "@/shared/lib/query-keys"
import { strings } from "@/shared/strings"
import { toastError } from "@/shared/toast"
import { Button } from "@/shared/ui/button"
import { Label } from "@/shared/ui/label"

const text = strings.connections.form.certificate

// The root certificate of a connection that verifies the server: a button that
// opens the file dialog, a summary of what was chosen (read by Go, so that no
// certificate is parsed here), and the choice to use the roots of the system
// instead. The PEM text is the form's value; the file is read on the Go side.
export function CertificateField({
  value,
  onChange,
  useSystemRoots,
  onUseSystemRootsChange,
  error,
}: {
  value: string
  onChange: (pem: string) => void
  useSystemRoots: boolean
  onUseSystemRootsChange: (use: boolean) => void
  error?: string
}) {
  const { data, isError } = useQuery({
    queryKey: queryKeys.certificate(value),
    queryFn: () => connections.describeCertificate(value),
    enabled: value !== "",
    meta: { silent: true },
  })

  async function choose() {
    try {
      const pem = await connections.chooseCertificate()
      // "" means the user cancelled: keep what was there.
      if (pem !== "") onChange(pem)
    } catch (e) {
      toastError(toAppError(e), text.label)
    }
  }

  return (
    <div className="grid gap-2">
      <div className="grid grid-cols-4 items-start gap-4">
        <Label className="pt-2 text-right">{text.label}</Label>
        <div className="col-span-3 grid gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" size="sm" onClick={choose}>
              {value ? text.replace : text.choose}
            </Button>
            {value && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => onChange("")}
              >
                {text.remove}
              </Button>
            )}
          </div>
          {value === "" && <p className="text-sm text-ps-text2">{text.none}</p>}
          {isError && (
            <p role="alert" className="text-sm text-ps-err">
              {text.loadFailed}
            </p>
          )}
          {data && (
            <ul className="grid gap-1 text-sm">
              {data.map((cert, i) => (
                <li key={i} className="text-ps-text2">
                  <span className="text-ps-text">{cert.subject}</span>
                  {" · "}
                  {text.issuedBy(cert.issuer)}
                  {" · "}
                  {cert.expired ? (
                    <span className="text-ps-err">{text.expired}</span>
                  ) : (
                    text.expires(new Date(cert.notAfter).toLocaleDateString())
                  )}
                </li>
              ))}
            </ul>
          )}
          {value === "" && (
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 size-4 accent-ps-accent"
                checked={useSystemRoots}
                onChange={(e) => onUseSystemRootsChange(e.target.checked)}
              />
              <span>
                {text.useSystem}
                <span className="block text-ps-text2">
                  {text.useSystemHint}
                </span>
              </span>
            </label>
          )}
          {error && (
            <p role="alert" className="text-sm text-ps-err">
              {error}
            </p>
          )}
        </div>
      </div>
    </div>
  )
}
