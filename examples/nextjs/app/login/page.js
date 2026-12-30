export default function Login() {
  return (
    <main>
      <h1>Sign in</h1>
      <form method="post" action="/api/login">
        <p><label>Email <input name="email" type="email" /></label></p>
        <p><label>Password <input name="password" type="password" /></label></p>
        <button>Sign in</button>
      </form>
    </main>
  );
}
