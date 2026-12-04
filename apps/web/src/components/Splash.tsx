export function Splash({ message, inline = false }: { message: string; inline?: boolean }) {
  return (
    <div className={inline ? "splash inline" : "splash"}>
      <span className="spinner" />
      {message}
    </div>
  );
}
