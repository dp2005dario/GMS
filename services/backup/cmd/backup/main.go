// gms-backup: copias de seguridad cifradas de PostgreSQL, comprobadas restaurándolas.
//
//	gms-backup serve      servicio: una copia al día (BACKUP_AT) y otra al arrancar si falta la de hoy
//	gms-backup run        una copia ahora
//	gms-backup list       lista las copias
//	gms-backup verify     restaura una copia en una base temporal y comprueba que cuadra
//	gms-backup restore    recupera una copia en un servidor (BORRA la base de destino)
//	gms-backup keygen     crea un par de claves de age
//	gms-backup health     comprobación de salud para Docker
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"text/tabwriter"
	"time"
	_ "time/tzdata" // la imagen no trae zonas horarias

	"github.com/dp2005dario/GMS/services/backup/internal/backup"
	"github.com/dp2005dario/GMS/services/backup/internal/crypt"
	"github.com/dp2005dario/GMS/services/backup/internal/retention"
	"github.com/dp2005dario/GMS/services/backup/internal/schedule"
	"github.com/dp2005dario/GMS/services/backup/internal/store"
)

const usage = `gms-backup: copias de seguridad cifradas de PostgreSQL

Uso:
  gms-backup serve                         servicio programado (lo que arranca Docker)
  gms-backup run                           hace una copia ahora
  gms-backup list    [--base gms]          lista las copias
  gms-backup verify  [--base gms] [--copia ultima|MARCA]
  gms-backup restore --base gms [--copia ultima|MARCA] --destino URL [--como NOMBRE] --confirmar
  gms-backup keygen                        crea un par de claves de age
  gms-backup health                        ¿la última copia es reciente?

La configuración va en variables de entorno BACKUP_*: mira infra/.env.example.
`

func main() {
	log := slog.New(slog.NewTextHandler(os.Stderr, nil))
	slog.SetDefault(log)
	if len(os.Args) < 2 {
		fmt.Fprint(os.Stderr, usage)
		os.Exit(2)
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	var err error
	switch os.Args[1] {
	case "serve":
		err = cmdServe(ctx, log)
	case "run":
		err = cmdRun(ctx, log)
	case "list":
		err = cmdList(ctx, os.Args[2:])
	case "verify":
		err = cmdVerify(ctx, os.Args[2:])
	case "restore":
		err = cmdRestore(ctx, os.Args[2:])
	case "keygen":
		err = cmdKeygen()
	case "health":
		err = cmdHealth()
	case "-h", "--help", "help":
		fmt.Print(usage)
	default:
		fmt.Fprintf(os.Stderr, "Orden desconocida %q.\n\n%s", os.Args[1], usage)
		os.Exit(2)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "Error:", err)
		os.Exit(1)
	}
}

// ---------- configuración ----------

func env(key, def string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return def
}

func envInt(key string, def int) (int, error) {
	v := env(key, strconv.Itoa(def))
	n, err := strconv.Atoi(v)
	if err != nil || n < 0 {
		return 0, fmt.Errorf("%s debe ser un número entero ≥ 0, no %q", key, v)
	}
	return n, nil
}

func required(key string) (string, error) {
	v := env(key, "")
	if v == "" {
		return "", fmt.Errorf("falta la variable de entorno %s", key)
	}
	return v, nil
}

func newService(ctx context.Context, log *slog.Logger) (*backup.Service, error) {
	dbURL, err := required("BACKUP_DATABASE_URL")
	if err != nil {
		return nil, err
	}
	recipient, err := required("BACKUP_AGE_RECIPIENT")
	if err != nil {
		return nil, fmt.Errorf("%w (genera las claves con: gms-backup keygen)", err)
	}
	if _, err := crypt.Encrypt(discard{}, recipient); err != nil {
		return nil, err
	}
	identity := env("BACKUP_AGE_IDENTITY", "")
	if identity != "" {
		if _, err := crypt.Decrypt(strings.NewReader(""), identity); err != nil && strings.Contains(err.Error(), "no válida") {
			return nil, err
		}
	}
	s3URL, err := required("BACKUP_S3_URL")
	if err != nil {
		return nil, err
	}
	access, err := required("BACKUP_S3_ACCESS_KEY")
	if err != nil {
		return nil, err
	}
	secret, err := required("BACKUP_S3_SECRET_KEY")
	if err != nil {
		return nil, err
	}
	st, err := store.NewS3(s3URL, access, secret, env("BACKUP_S3_BUCKET", "gms-copias"))
	if err != nil {
		return nil, err
	}
	if err := st.EnsureBucket(ctx); err != nil {
		return nil, err
	}
	loc, err := time.LoadLocation(env("BACKUP_TZ", "Europe/Madrid"))
	if err != nil {
		return nil, fmt.Errorf("zona horaria no válida: %w", err)
	}
	var p retention.Policy
	if p.Daily, err = envInt("BACKUP_KEEP_DAILY", 7); err != nil {
		return nil, err
	}
	if p.Weekly, err = envInt("BACKUP_KEEP_WEEKLY", 4); err != nil {
		return nil, err
	}
	if p.Monthly, err = envInt("BACKUP_KEEP_MONTHLY", 6); err != nil {
		return nil, err
	}
	svc := &backup.Service{
		DBURL:     dbURL,
		Databases: strings.Split(env("BACKUP_DATABASES", "gms,keycloak"), ","),
		Recipient: recipient,
		Identity:  identity,
		Store:     st,
		Policy:    p,
		Location:  loc,
		Log:       log,
	}
	if sas := env("BACKUP_AZURE_SAS_URL", ""); sas != "" {
		az, err := store.NewAzure(sas, nil)
		if err != nil {
			return nil, err
		}
		svc.Offsite = az
	}
	return svc, nil
}

type discard struct{}

func (discard) Write(p []byte) (int, error) { return len(p), nil }

// ---------- estado (para la comprobación de salud) ----------

type state struct {
	LastAttempt time.Time `json:"ultimo_intento"`
	LastSuccess time.Time `json:"ultimo_exito"`
	LastError   string    `json:"ultimo_error,omitempty"`
}

func statePath() string { return filepath.Join(env("BACKUP_STATE_DIR", os.TempDir()), "estado.json") }

func readState() (state, error) {
	var st state
	b, err := os.ReadFile(statePath())
	if err != nil {
		return st, err
	}
	return st, json.Unmarshal(b, &st)
}

func writeState(st state) {
	b, _ := json.MarshalIndent(st, "", "  ")
	tmp := statePath() + ".tmp"
	if err := os.WriteFile(tmp, b, 0o600); err == nil {
		_ = os.Rename(tmp, statePath())
	}
}

// ---------- órdenes ----------

func runAndRecord(ctx context.Context, svc *backup.Service, log *slog.Logger) error {
	st, _ := readState()
	st.LastAttempt = time.Now().UTC()
	res, err := svc.Run(ctx)
	if err != nil {
		st.LastError = err.Error()
		log.Error("la copia de seguridad ha fallado", "error", err)
	} else {
		st.LastSuccess, st.LastError = st.LastAttempt, ""
		log.Info("copias terminadas", "bases", len(res.Manifests), "borradas_por_retencion", res.Deleted)
	}
	writeState(st)
	return err
}

func cmdRun(ctx context.Context, log *slog.Logger) error {
	svc, err := newService(ctx, log)
	if err != nil {
		return err
	}
	return runAndRecord(ctx, svc, log)
}

func cmdServe(ctx context.Context, log *slog.Logger) error {
	var svc *backup.Service
	// El almacenamiento o PostgreSQL pueden tardar en arrancar, y el rol gms_backup no existe
	// hasta que la API aplica su migración: se reintenta hasta poder entrar.
	for {
		var err error
		if svc, err = newService(ctx, log); err == nil {
			if err = svc.Ping(ctx); err == nil {
				break
			}
		}
		if strings.Contains(err.Error(), "falta la variable") || strings.Contains(err.Error(), "no válid") {
			// Error de configuración: reiniciar no lo arregla. Se avisa y se espera (el contenedor sale «unhealthy»)
			// en lugar de reiniciarse en bucle.
			log.Error("las copias de seguridad NO están funcionando: revisa infra/.env", "error", err)
			<-ctx.Done()
			return nil
		}
		log.Warn("aún no se puede preparar el servicio de copias; reintento en 10 s", "error", err)
		select {
		case <-ctx.Done():
			return nil
		case <-time.After(10 * time.Second):
		}
	}
	sched, err := schedule.Parse(env("BACKUP_AT", "03:30"), svc.Location)
	if err != nil {
		return err
	}
	if svc.Identity == "" {
		log.Warn("sin BACKUP_AGE_IDENTITY: las copias se harán pero NO se comprobarán restaurándolas")
	}

	// ¿Falta la copia de hoy? (el PC pudo estar apagado a la hora programada)
	last := latestCopy(ctx, svc)
	next := time.Now()
	if !sched.Due(last, time.Now()) {
		next = sched.Next(time.Now())
	}
	for {
		log.Info("próxima copia", "fecha", next.In(svc.Location).Format("2006-01-02 15:04 MST"))
		select {
		case <-ctx.Done():
			log.Info("servicio de copias detenido")
			return nil
		case <-time.After(time.Until(next)):
		}
		if err := runAndRecord(ctx, svc, log); err != nil && ctx.Err() == nil {
			// Reintento en una hora, sin pasarse de la siguiente copia programada.
			next = time.Now().Add(time.Hour)
			if n := sched.Next(time.Now()); n.Before(next) {
				next = n
			}
			continue
		}
		next = sched.Next(time.Now())
	}
}

func latestCopy(ctx context.Context, svc *backup.Service) time.Time {
	var oldest time.Time
	for i, db := range svc.Databases {
		ms, err := svc.List(ctx, db)
		if err != nil || len(ms) == 0 {
			return time.Time{}
		}
		if i == 0 || ms[0].CreatedAt.Before(oldest) {
			oldest = ms[0].CreatedAt
		}
	}
	return oldest
}

func cmdList(ctx context.Context, args []string) error {
	fs := flag.NewFlagSet("list", flag.ExitOnError)
	db := fs.String("base", "", "solo esta base (por defecto, todas)")
	_ = fs.Parse(args)
	svc, err := newService(ctx, slog.New(slog.NewTextHandler(os.Stderr, &slog.HandlerOptions{Level: slog.LevelWarn})))
	if err != nil {
		return err
	}
	dbs := svc.Databases
	if *db != "" {
		dbs = []string{*db}
	}
	w := tabwriter.NewWriter(os.Stdout, 0, 0, 2, ' ', 0)
	fmt.Fprintln(w, "BASE\tMARCA\tFECHA\tTAMAÑO\tTABLAS\tCOMPROBADA\tRÉPLICA")
	for _, d := range dbs {
		ms, err := svc.List(ctx, d)
		if err != nil {
			return err
		}
		for _, m := range ms {
			fmt.Fprintf(w, "%s\t%s\t%s\t%s\t%d\t%s\t%s\n", m.Database, m.Stamp,
				m.CreatedAt.In(svc.Location).Format("2006-01-02 15:04"), humanBytes(m.DumpSize),
				len(m.Contents.Tables), verified(m), yesNo(m.Offsite))
		}
	}
	return w.Flush()
}

func cmdVerify(ctx context.Context, args []string) error {
	fs := flag.NewFlagSet("verify", flag.ExitOnError)
	db := fs.String("base", "gms", "base de datos")
	stamp := fs.String("copia", "ultima", "marca de la copia o «ultima»")
	_ = fs.Parse(args)
	svc, err := newService(ctx, slog.Default())
	if err != nil {
		return err
	}
	m, err := svc.Verify(ctx, *db, *stamp)
	if err != nil {
		return err
	}
	what := fmt.Sprintf("%d tablas", len(m.Contents.Tables))
	if n := len(m.Contents.AuditHeads); n > 0 {
		what += fmt.Sprintf(" y %d crónicas", n)
	}
	fmt.Printf("✔ La copia %s de %s se restaura entera: %s cuadran con el original.\n", m.Stamp, m.Database, what)
	return nil
}

func cmdRestore(ctx context.Context, args []string) error {
	fs := flag.NewFlagSet("restore", flag.ExitOnError)
	db := fs.String("base", "", "base de datos de la copia (gms o keycloak)")
	stamp := fs.String("copia", "ultima", "marca de la copia o «ultima»")
	dest := fs.String("destino", "", "URL de un SUPERUSUARIO del servidor de destino, p. ej. postgresql://gms:…@postgres:5432")
	as := fs.String("como", "", "nombre de la base restaurada (por defecto, el mismo que el original)")
	confirm := fs.Bool("confirmar", false, "obligatorio: la base de destino se BORRA y se sustituye por la copia")
	_ = fs.Parse(args)
	if *db == "" || *dest == "" {
		return errors.New("faltan --base y --destino (mira: gms-backup help)")
	}
	if !*confirm {
		target := *as
		if target == "" {
			target = *db
		}
		return fmt.Errorf("esto BORRA la base %q del destino y la sustituye por la copia: añade --confirmar si es lo que quieres", target)
	}
	svc, err := newService(ctx, slog.Default())
	if err != nil {
		return err
	}
	m, err := svc.Restore(ctx, *db, *stamp, backup.RestoreOptions{AdminURL: *dest, Target: *as})
	if err != nil {
		return err
	}
	fmt.Printf("✔ Restaurada la copia %s de %s (%s): %d tablas comprobadas.\n", m.Stamp, m.Database,
		m.CreatedAt.In(svc.Location).Format("2006-01-02 15:04"), len(m.Contents.Tables))
	return nil
}

func cmdKeygen() error {
	id, rcpt, err := crypt.GenerateKey()
	if err != nil {
		return err
	}
	fmt.Printf(`# Clave pública: va en infra/.env como BACKUP_AGE_RECIPIENT
BACKUP_AGE_RECIPIENT=%s

# Clave privada: va en infra/.env como BACKUP_AGE_IDENTITY y, además, GUÁRDALA FUERA DEL PC
# (gestor de contraseñas o papel). Sin ella las copias no se pueden recuperar.
BACKUP_AGE_IDENTITY=%s
`, rcpt, id)
	return nil
}

// cmdHealth: sano si hubo una copia buena en las últimas 26 h (24 h + margen para que termine).
func cmdHealth() error {
	st, err := readState()
	if err != nil {
		return fmt.Errorf("aún no hay estado: %w", err)
	}
	if age := time.Since(st.LastSuccess); age > 26*time.Hour {
		msg := fmt.Sprintf("la última copia buena es de hace %s", age.Round(time.Minute))
		if st.LastError != "" {
			msg += "; último error: " + st.LastError
		}
		return errors.New(msg)
	}
	fmt.Println("ok")
	return nil
}

func verified(m backup.Manifest) string {
	switch {
	case m.Verified == nil:
		return "no"
	case m.Verified.OK:
		return "sí"
	default:
		return "FALLÓ"
	}
}

func yesNo(b bool) string {
	if b {
		return "sí"
	}
	return "no"
}

func humanBytes(n int64) string {
	switch {
	case n >= 1<<30:
		return fmt.Sprintf("%.1f GB", float64(n)/(1<<30))
	case n >= 1<<20:
		return fmt.Sprintf("%.1f MB", float64(n)/(1<<20))
	case n >= 1<<10:
		return fmt.Sprintf("%.0f KB", float64(n)/(1<<10))
	}
	return fmt.Sprintf("%d B", n)
}
