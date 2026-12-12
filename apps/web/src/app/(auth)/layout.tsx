export default function AuthLayout({ children }: LayoutProps<'/'>) {
  return (
    <main className="bg-muted/40 flex min-h-screen flex-1 items-center justify-center p-4">
      <div className="w-full max-w-sm space-y-6">
        <div className="text-center">
          <div className="bg-primary text-primary-foreground mx-auto mb-3 flex size-12 items-center justify-center rounded-xl text-lg font-bold">
            H
          </div>
          <h1 className="text-xl font-semibold">HRIS Absensi</h1>
          <p className="text-muted-foreground text-sm">Absensi karyawan dengan pengenalan wajah</p>
        </div>
        {children}
      </div>
    </main>
  );
}
