import { create } from "zustand"
import { AppError, connections, toAppError, type SSHHost } from "@/api"
import { strings } from "@/shared/strings"

// A question about the key of an SSH server, and where its answer goes.
interface Question {
  host: SSHHost
  answer: (trusted: boolean) => void
}

interface TrustState {
  // The dialog shows the first one.
  questions: Question[]
  // Answers the first question, and the others about the same key.
  answer: (trusted: boolean) => void
}

const sameKey = (a: SSHHost, b: SSHHost) =>
  a.address === b.address && a.fingerprint === b.fingerprint

export const useTrustStore = create<TrustState>((set, get) => ({
  questions: [],
  answer: (trusted) => {
    const { questions } = get()
    if (questions.length === 0) return
    const [{ host }] = questions
    set({ questions: questions.filter((q) => !sameKey(q.host, host)) })
    for (const q of questions) if (sameKey(q.host, host)) q.answer(trusted)
  },
}))

function ask(host: SSHHost): Promise<boolean> {
  return new Promise((answer) => {
    useTrustStore.setState((s) => ({
      questions: [...s.questions, { host, answer }],
    }))
  })
}

// Runs a call that may connect through SSH. When the server is new, it shows the
// fingerprint, and runs the call again once the user trusts it. Any other error
// goes to the caller, a changed key among them: there is no way around that one.
// `wanted` says whether the user still waits for the result.
export async function withTrust<T>(
  run: () => Promise<T>,
  wanted: () => boolean = () => true,
): Promise<T> {
  try {
    return await run()
  } catch (error) {
    const { code, sshHost } = toAppError(error)
    if (code !== "SSH_HOST_UNKNOWN" || !sshHost || !wanted()) throw error

    if (!(await ask(sshHost)) || !wanted()) {
      throw new AppError("CANCELLED", strings.connections.ssh.trust.refused)
    }
    await connections.trustSSHHost(sshHost.address, sshHost.fingerprint)
    return run()
  }
}
