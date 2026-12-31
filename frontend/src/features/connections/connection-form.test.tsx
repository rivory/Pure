import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { AppError, connections, model } from "@/api"
import { makeConnection } from "@/test/fixtures"
import { renderWithProviders } from "@/test/render"
import { ConnectionForm } from "./connection-form"

vi.mock("@/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api")>()),
  connections: {
    keychainAvailable: vi.fn(),
    chooseCertificate: vi.fn(),
    describeCertificate: vi.fn(),
  },
}))
vi.mock("@/shared/toast", () => ({
  toastError: vi.fn(),
  toastFailure: vi.fn(),
  toastSuccess: vi.fn(),
  toastInfo: vi.fn(),
}))

// Radix Select asks for pointer capture, which jsdom does not have.
Element.prototype.hasPointerCapture = () => false
Element.prototype.setPointerCapture = () => undefined
Element.prototype.releasePointerCapture = () => undefined

const PEM = "-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----\n"

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(connections.keychainAvailable).mockResolvedValue(true)
  vi.mocked(connections.describeCertificate).mockResolvedValue([
    model.CertificateInfo.createFrom({
      subject: "Acme Root",
      issuer: "Acme Root CA",
      notAfter: "2099-01-01T00:00:00Z",
      expired: false,
    }),
  ])
})

function setup(
  props: {
    mode?: "add" | "edit"
    connection?: model.Connection
  } = {},
) {
  const onSubmit = vi.fn()
  const user = userEvent.setup()
  renderWithProviders(
    <ConnectionForm
      mode={props.mode ?? "add"}
      connection={props.connection}
      submitLabel="Save"
      pending={false}
      onSubmit={onSubmit}
    />,
  )
  return { user, onSubmit }
}

async function openAdvanced(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Advanced" }))
}

async function chooseMode(
  user: ReturnType<typeof userEvent.setup>,
  name: string,
) {
  await user.click(screen.getByRole("combobox"))
  await user.click(await screen.findByRole("option", { name }))
}

async function fillBasics(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText("Host"), "db.example.com")
  await user.type(screen.getByLabelText("Username"), "app")
}

describe("ConnectionForm fields", () => {
  it("asks for the host and the user name, next to their fields", async () => {
    const { user, onSubmit } = setup()

    await user.click(screen.getByRole("button", { name: "Save" }))

    expect(await screen.findByText("Enter the host.")).toBeInTheDocument()
    expect(screen.getByText("Enter the user name.")).toBeInTheDocument()
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it.each(["0", "65536", "54x2", "", "-1"])(
    "refuses the port %j",
    async (port) => {
      const { user, onSubmit } = setup()
      await fillBasics(user)
      const field = screen.getByLabelText("Port")
      await user.clear(field)
      if (port) await user.type(field, port)

      await user.click(screen.getByRole("button", { name: "Save" }))

      expect(
        await screen.findByText("The port is a number from 1 to 65535."),
      ).toBeInTheDocument()
      expect(onSubmit).not.toHaveBeenCalled()
    },
  )

  it.each([
    ["1", 1],
    ["543", 543],
    ["15432", 15432],
    ["65535", 65535],
  ])("accepts the port %s", async (port, expected) => {
    const { user, onSubmit } = setup()
    await fillBasics(user)
    const field = screen.getByLabelText("Port")
    await user.clear(field)
    await user.type(field, port)

    await user.click(screen.getByRole("button", { name: "Save" }))

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit.mock.calls[0][0]).toMatchObject({ port: expected })
  })

  it("names an unnamed connection database@host, and saves the password", async () => {
    const { user, onSubmit } = setup()
    await fillBasics(user)
    await user.type(screen.getByLabelText("Password"), "pw")
    await user.type(screen.getByLabelText("Database"), "shop")

    await user.click(screen.getByRole("button", { name: "Save" }))

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    const [saved, creds] = onSubmit.mock.calls[0]
    expect(saved).toMatchObject({
      name: "shop@db.example.com",
      host: "db.example.com",
      port: 5432,
      username: "app",
      database: "shop",
      sslMode: "",
      sslRootCert: "",
      savePassword: true,
    })
    expect(creds).toEqual({ password: "pw", sshSecret: "" })
  })
})

describe("ConnectionForm URL", () => {
  it("fills the fields from a pasted URL and empties the URL field", async () => {
    const { user } = setup()

    await user.click(screen.getByLabelText("Connection URL"))
    await user.paste(
      "postgres://app:s3cret@db.example.com:6543/shop?sslmode=require",
    )

    await waitFor(() =>
      expect(screen.getByLabelText("Host")).toHaveValue("db.example.com"),
    )
    expect(screen.getByLabelText("Port")).toHaveValue("6543")
    expect(screen.getByLabelText("Username")).toHaveValue("app")
    expect(screen.getByLabelText("Password")).toHaveValue("s3cret")
    expect(screen.getByLabelText("Database")).toHaveValue("shop")
    expect(screen.getByLabelText("Connection URL")).toHaveValue("")
    // The mode is in Advanced, which opens to show it.
    expect(await screen.findByRole("combobox")).toHaveTextContent(
      "Require encryption",
    )
  })

  it("leaves other fields alone when the URL does not name them", async () => {
    const { user } = setup()
    await user.type(screen.getByLabelText("Username"), "me")

    await user.click(screen.getByLabelText("Connection URL"))
    await user.paste("postgres://db.example.com")

    await waitFor(() =>
      expect(screen.getByLabelText("Host")).toHaveValue("db.example.com"),
    )
    expect(screen.getByLabelText("Username")).toHaveValue("me")
  })

  it("reads a URL pasted into the host field", async () => {
    const { user } = setup()

    await user.click(screen.getByLabelText("Host"))
    await user.paste("postgres://app@db.example.com/shop")

    await waitFor(() =>
      expect(screen.getByLabelText("Username")).toHaveValue("app"),
    )
    expect(screen.getByLabelText("Database")).toHaveValue("shop")
  })

  it.each([
    ["host=localhost dbname=x", /not supported/],
    ["postgres://a:1,b:2/db", /several hosts/],
    ["postgres://u@h:abc/d", /could not be read/],
  ])("shows why %s is not read", async (text, message) => {
    const { user } = setup()

    await user.click(screen.getByLabelText("Connection URL"))
    await user.paste(text)

    expect(await screen.findByRole("alert")).toHaveTextContent(message)
  })

  it("explains what it did not use", async () => {
    const { user } = setup()

    await user.click(screen.getByLabelText("Connection URL"))
    await user.paste(
      "postgres://h/d?sslmode=allow&sslrootcert=/x/ca.pem&application_name=a",
    )

    expect(
      await screen.findByText("sslmode=allow was set to Prefer encryption."),
    ).toBeInTheDocument()
    expect(
      screen.getByText(/root certificate file in the URL is not read/),
    ).toBeInTheDocument()
    expect(screen.getByText("Not used: application_name.")).toBeInTheDocument()
  })
})

describe("ConnectionForm SSL", () => {
  it("needs a certificate for a verify mode, unless the system's are meant", async () => {
    const { user, onSubmit } = setup()
    await fillBasics(user)
    await openAdvanced(user)
    await chooseMode(user, "Verify the certificate and the host name")

    await user.click(screen.getByRole("button", { name: "Save" }))
    expect(
      await screen.findByText(/Choose the root certificate of the server/),
    ).toBeInTheDocument()
    expect(onSubmit).not.toHaveBeenCalled()

    await user.click(
      screen.getByRole("checkbox", {
        name: /Use the system's trusted certificates/,
      }),
    )
    await user.click(screen.getByRole("button", { name: "Save" }))

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit.mock.calls[0][0]).toMatchObject({
      sslMode: "verify-full",
      sslRootCert: "",
    })
  })

  it("shows what the chosen certificate is and saves its text", async () => {
    vi.mocked(connections.chooseCertificate).mockResolvedValue(PEM)
    const { user, onSubmit } = setup()
    await fillBasics(user)
    await openAdvanced(user)
    await chooseMode(user, "Verify the certificate (CA)")

    await user.click(screen.getByRole("button", { name: "Choose file" }))

    expect(await screen.findByText("Acme Root")).toBeInTheDocument()
    expect(screen.getByText(/issued by Acme Root CA/)).toBeInTheDocument()
    expect(connections.describeCertificate).toHaveBeenCalledWith(PEM)

    await user.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit.mock.calls[0][0]).toMatchObject({
      sslMode: "verify-ca",
      sslRootCert: PEM,
    })
  })

  it("keeps the certificate when the file dialog is cancelled", async () => {
    vi.mocked(connections.chooseCertificate).mockResolvedValue("")
    const { user } = setup()
    await openAdvanced(user)
    await chooseMode(user, "Verify the certificate (CA)")

    await user.click(screen.getByRole("button", { name: "Choose file" }))

    await waitFor(() =>
      expect(connections.chooseCertificate).toHaveBeenCalled(),
    )
    expect(screen.getByText("No certificate chosen.")).toBeInTheDocument()
    expect(connections.describeCertificate).not.toHaveBeenCalled()
  })

  it("says when a certificate has expired", async () => {
    vi.mocked(connections.chooseCertificate).mockResolvedValue(PEM)
    vi.mocked(connections.describeCertificate).mockResolvedValue([
      model.CertificateInfo.createFrom({
        subject: "Old Root",
        issuer: "Old Root",
        notAfter: "2001-01-01T00:00:00Z",
        expired: true,
      }),
    ])
    const { user } = setup()
    await openAdvanced(user)
    await chooseMode(user, "Verify the certificate (CA)")

    await user.click(screen.getByRole("button", { name: "Choose file" }))

    expect(await screen.findByText("expired")).toBeInTheDocument()
  })

  it("shows a refused certificate file and keeps the form usable", async () => {
    vi.mocked(connections.chooseCertificate).mockRejectedValue(
      new AppError("VALIDATION", "not a certificate"),
    )
    const { user } = setup()
    await openAdvanced(user)
    await chooseMode(user, "Verify the certificate (CA)")

    await user.click(screen.getByRole("button", { name: "Choose file" }))

    await waitFor(() =>
      expect(connections.chooseCertificate).toHaveBeenCalled(),
    )
    expect(screen.getByRole("button", { name: "Choose file" })).toBeEnabled()
  })

  it("refuses a verify mode on a unix socket", async () => {
    const { user, onSubmit } = setup()
    await user.type(screen.getByLabelText("Host"), "/var/run/postgresql")
    await user.type(screen.getByLabelText("Username"), "app")
    await openAdvanced(user)
    await chooseMode(user, "Verify the certificate (CA)")
    await user.click(
      screen.getByRole("checkbox", {
        name: /Use the system's trusted certificates/,
      }),
    )

    await user.click(screen.getByRole("button", { name: "Save" }))

    expect(
      await screen.findByText(/do not apply to a unix socket/),
    ).toBeInTheDocument()
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it("does not keep the certificate of a mode that does not verify", async () => {
    vi.mocked(connections.chooseCertificate).mockResolvedValue(PEM)
    const { user, onSubmit } = setup()
    await fillBasics(user)
    await openAdvanced(user)
    await chooseMode(user, "Verify the certificate (CA)")
    await user.click(screen.getByRole("button", { name: "Choose file" }))
    await screen.findByText("Acme Root")
    await chooseMode(user, "Require encryption")

    await user.click(screen.getByRole("button", { name: "Save" }))

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit.mock.calls[0][0]).toMatchObject({
      sslMode: "require",
      sslRootCert: "",
    })
  })

  it("warns about a weak mode on a remote host only", async () => {
    const { user } = setup()
    await user.type(screen.getByLabelText("Host"), "db.example.com")
    await openAdvanced(user)

    await chooseMode(user, "No encryption")
    expect(screen.getByRole("status")).toHaveTextContent(/without checking/)

    await chooseMode(user, "Require encryption")
    expect(screen.getByRole("status")).toHaveTextContent(/without checking/)

    await chooseMode(user, "Prefer encryption")
    expect(screen.queryByRole("status")).toBeNull()

    await chooseMode(user, "Automatic")
    expect(screen.getByRole("status")).toHaveTextContent(
      /Automatic encrypts the connection/,
    )

    await user.clear(screen.getByLabelText("Host"))
    await user.type(screen.getByLabelText("Host"), "localhost")
    expect(screen.queryByRole("status")).toBeNull()
    await chooseMode(user, "No encryption")
    expect(screen.queryByRole("status")).toBeNull()
  })
})

describe("ConnectionForm save password", () => {
  it("is shown with a keychain, and can be turned off", async () => {
    const { user, onSubmit } = setup()
    await fillBasics(user)
    await openAdvanced(user)

    const box = await screen.findByRole("checkbox", {
      name: /Save the password in the system keychain/,
    })
    expect(box).toBeChecked()
    await user.click(box)
    await user.click(screen.getByRole("button", { name: "Save" }))

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit.mock.calls[0][0]).toMatchObject({ savePassword: false })
  })

  it("is hidden, and saved as off, without a keychain", async () => {
    vi.mocked(connections.keychainAvailable).mockResolvedValue(false)
    const { user, onSubmit } = setup()
    await fillBasics(user)
    await openAdvanced(user)

    await waitFor(() =>
      expect(connections.keychainAvailable).toHaveBeenCalled(),
    )
    expect(
      screen.queryByRole("checkbox", {
        name: /Save the password in the system keychain/,
      }),
    ).toBeNull()
    await user.click(screen.getByRole("button", { name: "Save" }))

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit.mock.calls[0][0]).toMatchObject({ savePassword: false })
  })
})

describe("ConnectionForm edit", () => {
  it("starts from the connection and keeps what the form does not touch", async () => {
    const connection = makeConnection({
      id: 7,
      uuid: "uuid-7",
      name: "Staging",
      host: "db.example.com",
      port: 6543,
      username: "app",
      database: "shop",
      sslMode: "verify-ca",
      sslRootCert: PEM,
      savePassword: false,
    })
    const { user, onSubmit } = setup({ mode: "edit", connection })

    expect(screen.getByLabelText("Name")).toHaveValue("Staging")
    expect(screen.getByLabelText("Port")).toHaveValue("6543")
    // The password is never prefilled; empty keeps the current one.
    expect(screen.getByLabelText("Password")).toHaveValue("")
    // Advanced is open, since its settings are not the defaults.
    expect(await screen.findByText("Acme Root")).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Save" }))

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    const [saved, creds] = onSubmit.mock.calls[0]
    expect(saved).toMatchObject({
      id: 7,
      uuid: "uuid-7",
      name: "Staging",
      host: "db.example.com",
      port: 6543,
      sslMode: "verify-ca",
      sslRootCert: PEM,
      savePassword: false,
    })
    expect(creds).toEqual({ password: "", sshSecret: "" })
  })

  it("shows a verify connection saved without a certificate as using the system's", async () => {
    const connection = makeConnection({ sslMode: "verify-full" })
    const { user, onSubmit } = setup({ mode: "edit", connection })

    expect(
      await screen.findByRole("checkbox", {
        name: /Use the system's trusted certificates/,
      }),
    ).toBeChecked()
    await user.click(screen.getByRole("button", { name: "Save" }))

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit.mock.calls[0][0]).toMatchObject({
      sslMode: "verify-full",
      sslRootCert: "",
    })
  })
})

describe("ConnectionForm SSH tunnel", () => {
  const ssh = {
    enabled: true,
    host: "bastion",
    port: 2222,
    user: "me",
    auth: "password",
    keyPath: "",
  }
  const toggle = () => screen.getByLabelText(/^Connect through an SSH tunnel/)

  it("is off by default, and then sends no settings", async () => {
    const { user, onSubmit } = setup()
    await fillBasics(user)
    await openAdvanced(user)
    expect(toggle()).not.toBeChecked()
    expect(screen.queryByLabelText("SSH host")).toBeNull()

    // Half-typed settings do not count once it is off again.
    await user.click(toggle())
    await user.type(screen.getByLabelText("SSH host"), "bastion")
    await user.click(toggle())
    await user.click(screen.getByRole("button", { name: "Save" }))

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit.mock.calls[0][0].ssh).toMatchObject({
      enabled: false,
      host: "",
      user: "",
    })
  })

  it("asks for what is missing, next to each field", async () => {
    const { user, onSubmit } = setup()
    await fillBasics(user)
    await openAdvanced(user)
    await user.click(toggle())
    await user.clear(screen.getByLabelText("SSH port"))
    await user.click(screen.getByLabelText("Sign in with"))
    await user.click(await screen.findByRole("option", { name: "Private key" }))

    await user.click(screen.getByRole("button", { name: "Save" }))

    expect(await screen.findByText("Enter the SSH host.")).toBeInTheDocument()
    expect(screen.getByText("Enter the SSH user.")).toBeInTheDocument()
    expect(
      screen.getByText("Enter the path of the private key."),
    ).toBeInTheDocument()
    expect(
      screen.getByText("The port is a number from 1 to 65535."),
    ).toBeInTheDocument()
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it("sends the settings, and the secret apart from them", async () => {
    const { user, onSubmit } = setup()
    await fillBasics(user)
    await openAdvanced(user)
    await user.click(toggle())
    await user.type(screen.getByLabelText("SSH host"), " bastion ")
    await user.type(screen.getByLabelText("SSH user"), "me")
    await user.click(screen.getByLabelText("Sign in with"))
    await user.click(await screen.findByRole("option", { name: "Private key" }))
    await user.type(screen.getByLabelText("Key file"), "~/.ssh/id")
    await user.type(screen.getByLabelText("Passphrase"), "s3cret")

    await user.click(screen.getByRole("button", { name: "Save" }))

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    const [saved, creds] = onSubmit.mock.calls[0]
    expect(saved.ssh).toMatchObject({
      enabled: true,
      host: "bastion",
      port: 22,
      user: "me",
      auth: "key",
      keyPath: "~/.ssh/id",
    })
    expect(creds).toEqual({ password: "", sshSecret: "s3cret" })
    expect(JSON.stringify(saved)).not.toContain("s3cret")
  })

  it("forgets a typed secret when the way to sign in changes", async () => {
    const { user } = setup()
    await openAdvanced(user)
    await user.click(toggle())
    await user.click(screen.getByLabelText("Sign in with"))
    await user.click(await screen.findByRole("option", { name: "Private key" }))
    await user.type(screen.getByLabelText("Passphrase"), "s3cret")
    await user.click(screen.getByLabelText("Sign in with"))
    await user.click(await screen.findByRole("option", { name: "Password" }))

    expect(screen.getByLabelText("SSH password")).toHaveValue("")
  })

  it("opens Advanced on an edit, and says when the saved secret no longer counts", async () => {
    const { user } = setup({
      mode: "edit",
      connection: makeConnection({ ssh }),
    })

    expect(screen.getByLabelText("SSH port")).toHaveValue("2222")
    const secret = screen.getByLabelText("SSH password")
    expect(secret).toHaveValue("")
    expect(secret).toHaveAttribute("placeholder", "Unchanged")

    await user.type(screen.getByLabelText("SSH host"), "2")

    expect(secret).not.toHaveAttribute("placeholder")
    expect(
      screen.getByText("The SSH settings changed, so enter it again."),
    ).toBeInTheDocument()
  })

  it("refuses a unix socket as the database host", async () => {
    const { user, onSubmit } = setup({
      mode: "edit",
      connection: makeConnection({ host: "/var/run/postgresql", ssh }),
    })

    await user.click(screen.getByRole("button", { name: "Save" }))

    expect(
      await screen.findByText(/A unix socket cannot be reached/),
    ).toBeInTheDocument()
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it("leaves the SSH fields alone when a URL is pasted", async () => {
    const { user } = setup({
      mode: "edit",
      connection: makeConnection({ ssh }),
    })

    await user.click(screen.getByLabelText("Connection URL"))
    await user.paste("postgres://app:pw@db.example.com:6543/shop")

    await waitFor(() =>
      expect(screen.getByLabelText("Host")).toHaveValue("db.example.com"),
    )
    expect(toggle()).toBeChecked()
    expect(screen.getByLabelText("SSH host")).toHaveValue("bastion")
    expect(screen.getByLabelText("SSH port")).toHaveValue("2222")
    expect(screen.getByLabelText("SSH user")).toHaveValue("me")
  })
})
