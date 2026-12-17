// El email se corta antes de la arroba y, solo si aun así no entra, dentro del nombre. Siempre se ve completo.
export default function EmailCelda({ email }) {
  const at = email.indexOf("@");
  if (at <= 0) return email;
  return <span title={email} style={{ overflowWrap: "anywhere" }}>{email.slice(0, at)}<wbr />{email.slice(at)}</span>;
}
