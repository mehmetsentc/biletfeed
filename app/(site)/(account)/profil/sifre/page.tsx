import { redirect } from 'next/navigation';

export default function ChangePasswordRedirect() {
  redirect('/profil/guvenlik?sifre=1');
}
