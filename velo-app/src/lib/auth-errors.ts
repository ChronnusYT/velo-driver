export function translateAuthError(msg: string): string {
  if (/invalid login credentials/i.test(msg)) return 'E-mail ou senha incorretos.';
  if (/email not confirmed/i.test(msg)) return 'Confirme seu e-mail pelo link que enviamos.';
  if (/already registered/i.test(msg)) return 'Este e-mail já tem conta. Faça login.';
  if (/password/i.test(msg)) return 'A senha precisa ter pelo menos 6 caracteres.';
  return msg;
}
