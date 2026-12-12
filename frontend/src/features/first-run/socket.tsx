// The Welcome picture: a plug about to go into a socket. Still for now; the
// canvas animation comes later. It says nothing the text does not, so it is
// hidden from screen readers.
export function Socket({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 160 80"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      {/* The socket */}
      <rect x="92" y="14" width="52" height="52" rx="12" />
      <circle cx="108" cy="34" r="3" fill="currentColor" stroke="none" />
      <circle cx="108" cy="46" r="3" fill="currentColor" stroke="none" />
      <path d="M144 40h10" />
      {/* The plug and its cable */}
      <rect x="40" y="26" width="38" height="28" rx="8" />
      <path d="M78 34h10M78 46h10" />
      <path d="M40 40H6" />
    </svg>
  )
}
