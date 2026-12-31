# BOLTYARD unattended deploy: install the build archive from the drop folder as the game
# server's build, safely. Run by the scheduled task "BoltyardDeploy" as SYSTEM, with NO
# arguments (the task passes none), from C:\boltyard-deploy\agent-deploy.ps1, which only
# administrators can change. setup-agent-deploy.ps1 installs it; see deploy/windows/README.md,
# "Unattended deploys".
#
# What it does, in order (each step refuses or rejects and records why on any doubt):
#   1. one run at a time (lock file held open for the whole run); a swap interrupted earlier
#      (journal file left behind) blocks every later run until an administrator looks
#   2. no C:\boltyard-deploy\incoming\boltyard-build.tgz -> "nothing"
#   3. opens the drop through a handle that must be a plain file at exactly that path (no
#      link, junction, hard link or device), copies it into staging (only SYSTEM and
#      Administrators can write there) and deletes it from incoming - every drop is consumed
#   4. /healthz shows players (clients > 0) or cannot be read -> refused, nothing touched
#   5. checks the whole archive (size, gzip, every tar header: only plain files and folders
#      under dist/ and dist-server/, safe names, dist/index.html + dist-server/serve.mjs),
#      extracts it with the same reader into staging and checks the extracted tree again
#   6. players check again, stops the Boltyard task and its node process, moves
#      dist + dist-server to previous\ (the older previous is kept until the end), moves the
#      new ones in, resets their permissions to inherit from C:\boltyard, starts the task
#   7. /healthz, /config.json and / (must be the new index.html) with retries; if the
#      server does not come back healthy, moves everything back, starts it again
#   8. writes C:\boltyard-deploy\log\status.json (atomically) and a log; keeps the last logs
# Never touches run.cmd, data\, logs\ or anything else in C:\boltyard.
#
# The parameters exist ONLY so the script can be tested unelevated in temp folders
# (scripts/agent-deploy-check.mjs). -TestMode replaces task and process control by log lines.
param(
  [string]$DeployRoot = 'C:\boltyard-deploy',
  [string]$ServerRoot = 'C:\boltyard',
  [string]$HealthBase = 'http://127.0.0.1:8080',
  [string]$TaskName = 'Boltyard',
  [switch]$TestMode,
  [int]$StartWaitSeconds = 3,
  [int]$HealthRetries = 15,
  [int]$HealthDelaySeconds = 2,
  [long]$MinArchiveBytes = 100KB,
  [long]$MaxArchiveBytes = 200MB,
  [long]$MaxExpandedBytes = 1GB,
  [int]$MaxEntries = 20000,
  [int]$KeepLogs = 20,
  [int]$TimeLimitMinutes = 4   # the swap must begin within this; the task kills the run after 15 min
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2

$Incoming = Join-Path $DeployRoot 'incoming'
$Drop = Join-Path $Incoming 'boltyard-build.tgz'
$LogDir = Join-Path $DeployRoot 'log'
$StatusFile = Join-Path $LogDir 'status.json'
$Staging = Join-Path $DeployRoot 'staging'
$LockFile = Join-Path $Staging 'lock'
$Journal = Join-Path $Staging 'swap-journal.json'
$Stamp = (Get-Date).ToString('yyyyMMdd-HHmmss-fff')
$RunDir = Join-Path $Staging "run-$Stamp"
$LogFile = Join-Path $LogDir "deploy-$Stamp.log"
$StartedAt = (Get-Date).ToUniversalTime()
$Deadline = (Get-Date).AddMinutes($TimeLimitMinutes)
$ServeMjs = Join-Path $ServerRoot 'dist-server\serve.mjs'

$S = @{ Result = 'failed'; Reason = ''; BuildId = $null; PreviousBuildId = $null; Health = ''; Sha256 = $null; Bytes = $null }

function Log([string]$m) {
  $line = '{0} {1}' -f (Get-Date).ToString('yyyy-MM-dd HH:mm:ss.fff'), $m
  Write-Host $line
  try { [IO.File]::AppendAllText($LogFile, $line + "`r`n") } catch { }
}

function Stop-Here([string]$result, [string]$reason) {
  $S.Result = $result; $S.Reason = $reason
  throw [System.OperationCanceledException]::new("$result")
}

function Assert-Time([string]$step) {
  if ((Get-Date) -gt $Deadline) { Stop-Here 'failed' "time limit of $TimeLimitMinutes min reached before: $step (nothing changed at that point)" }
}

# ---------------------------------------------------------------- archive reader (C#)
# Plain files and folders only; every name checked; the same code lists and extracts, so what
# is checked is exactly what is written. C# 5 (the compiler that ships with .NET Framework).
$Code = @'
using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Win32.SafeHandles;

namespace BoltyardDeploy
{
    public class RejectException : Exception { public RejectException(string m) : base(m) { } }

    public class Entry { public string Name; public bool IsDir; public long Size; }

    public class ConsumeResult { public long Bytes; public bool TooBig; public bool Deleted; public string DeleteError; }

    public static class DropFile
    {
        const uint GENERIC_READ = 0x80000000, DELETE = 0x00010000, OPEN_EXISTING = 3;
        const uint FILE_FLAG_OPEN_REPARSE_POINT = 0x00200000, FILE_FLAG_SEQUENTIAL_SCAN = 0x08000000;
        const uint SECURITY_SQOS_PRESENT = 0x00100000; // + SECURITY_ANONYMOUS (0): a pipe server learns nothing
        const uint ATTR_DIRECTORY = 0x10, ATTR_REPARSE_POINT = 0x400;

        [StructLayout(LayoutKind.Sequential)]
        struct BY_HANDLE_FILE_INFORMATION
        {
            public uint Attributes;
            public System.Runtime.InteropServices.ComTypes.FILETIME Created, Accessed, Written;
            public uint Volume, SizeHigh, SizeLow, Links, IndexHigh, IndexLow;
        }
        [StructLayout(LayoutKind.Sequential)]
        struct FILE_DISPOSITION_INFO { [MarshalAs(UnmanagedType.U1)] public bool DeleteFile; }

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        static extern SafeFileHandle CreateFileW(string name, uint access, uint share, IntPtr sa, uint disposition, uint flags, IntPtr template);
        [DllImport("kernel32.dll", SetLastError = true)]
        static extern uint GetFileType(SafeFileHandle h);
        [DllImport("kernel32.dll", SetLastError = true)]
        static extern bool GetFileInformationByHandle(SafeFileHandle h, out BY_HANDLE_FILE_INFORMATION info);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        static extern uint GetFinalPathNameByHandleW(SafeFileHandle h, StringBuilder path, uint size, uint flags);
        [DllImport("kernel32.dll", SetLastError = true)]
        static extern bool SetFileInformationByHandle(SafeFileHandle h, int infoClass, ref FILE_DISPOSITION_INFO info, uint size);

        // incoming\ is writable by the deploying account, so everything there is checked through
        // one open handle: it must be a plain disk file, one name only, and its real path must be
        // exactly dropPath (a junction or link anywhere on the way is refused and nothing is
        // deleted). The copy goes to destPath; the drop is then deleted through the same handle.
        public static ConsumeResult Consume(string dropPath, string destPath, long maxBytes)
        {
            string expected = @"\\?\" + Path.GetFullPath(dropPath);
            SafeFileHandle h = CreateFileW(dropPath, GENERIC_READ | DELETE, 0, IntPtr.Zero, OPEN_EXISTING,
                FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_SEQUENTIAL_SCAN | SECURITY_SQOS_PRESENT, IntPtr.Zero);
            if (h.IsInvalid)
            {
                int err = Marshal.GetLastWin32Error();
                h.Dispose();
                throw new RejectException("cannot open the archive in incoming (Windows error " + err + ": still being written, or not a plain file); left in place");
            }
            FileStream src = null;
            try
            {
                if (GetFileType(h) != 1) throw new RejectException("the archive in incoming is not a disk file; left in place");
                BY_HANDLE_FILE_INFORMATION info;
                if (!GetFileInformationByHandle(h, out info)) throw new RejectException("cannot read the archive's file information; left in place");
                if ((info.Attributes & (ATTR_DIRECTORY | ATTR_REPARSE_POINT)) != 0) throw new RejectException("the archive in incoming is a link or a folder, not a plain file; left in place");
                if (info.Links != 1) throw new RejectException("the archive in incoming has more than one name (hard link); left in place");
                StringBuilder sb = new StringBuilder(2048);
                uint n = GetFinalPathNameByHandleW(h, sb, (uint)sb.Capacity, 0);
                if (n == 0 || n >= sb.Capacity) throw new RejectException("cannot resolve the archive's real path; left in place");
                if (!string.Equals(sb.ToString(), expected, StringComparison.OrdinalIgnoreCase))
                    throw new RejectException("the archive's real path is not " + dropPath + " (a junction or link on the way?); not used, left in place");

                ConsumeResult r = new ConsumeResult();
                src = new FileStream(h, FileAccess.Read, 65536);
                try
                {
                    using (FileStream dst = new FileStream(destPath, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                    {
                        byte[] buf = new byte[65536];
                        int got;
                        while ((got = src.Read(buf, 0, buf.Length)) > 0)
                        {
                            r.Bytes += got;
                            if (r.Bytes > maxBytes) { r.TooBig = true; break; }
                            dst.Write(buf, 0, got);
                        }
                    }
                }
                finally
                {
                    FILE_DISPOSITION_INFO d = new FILE_DISPOSITION_INFO();
                    d.DeleteFile = true;
                    r.Deleted = SetFileInformationByHandle(h, 4 /* FileDispositionInfo */, ref d, (uint)Marshal.SizeOf(typeof(FILE_DISPOSITION_INFO)));
                    if (!r.Deleted) r.DeleteError = "Windows error " + Marshal.GetLastWin32Error();
                }
                return r;
            }
            finally
            {
                if (src != null) src.Dispose();
                h.Dispose();
            }
        }
    }

    public static class Tar
    {
        static readonly Regex Part = new Regex("^[A-Za-z0-9._-]{1,100}$");
        static readonly Regex Device = new Regex("^(CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9])$", RegexOptions.IgnoreCase);
        const long HeaderBudget = 64L * 1024 * 1024;

        static string Show(string s)
        {
            StringBuilder b = new StringBuilder();
            foreach (char c in s) { if (b.Length >= 120) { b.Append("..."); break; } b.Append(c >= ' ' && c < 127 ? c : '?'); }
            return b.ToString();
        }

        // Folder separator is '/'. Every part: letters, digits, '.', '_' or '-' (so no '\', ':',
        // '~', spaces, drive letters, control or non-ASCII characters), not '.' or '..', not
        // ending in '.', not a device name; the first part is exactly dist or dist-server.
        public static string CheckName(string name)
        {
            if (name.Length == 0) throw new RejectException("an entry has an empty name");
            if (name.Length > 200) throw new RejectException("name too long: " + Show(name));
            string[] parts = name.Split('/');
            foreach (string p in parts)
            {
                if (p.Length == 0) throw new RejectException("absolute path or empty folder name: " + Show(name));
                if (p.Length > 100) throw new RejectException("a name part is longer than 100 characters: " + Show(name));
                if (!Part.IsMatch(p)) throw new RejectException("name has characters outside A-Z a-z 0-9 . _ - : " + Show(name));
                if (p == "." || p == "..") throw new RejectException("'.' or '..' in a path: " + Show(name));
                if (p.EndsWith(".")) throw new RejectException("a name ends with '.': " + Show(name));
                string stem = p.Split('.')[0];
                if (Device.IsMatch(stem)) throw new RejectException("Windows device name: " + Show(name));
            }
            if (parts[0] != "dist" && parts[0] != "dist-server") throw new RejectException("entry outside dist/ and dist-server/: " + Show(name));
            return name;
        }

        class Reader
        {
            readonly Stream s; long budget;
            public Reader(Stream s, long budget) { this.s = s; this.budget = budget; }
            // true = a full block; false = clean end of stream; throws on a partial one
            public bool Read(byte[] buf, int count)
            {
                int off = 0;
                while (off < count)
                {
                    int got = s.Read(buf, off, count - off);
                    if (got <= 0) { if (off == 0) return false; throw new RejectException("archive is truncated (ends inside a block)"); }
                    off += got;
                }
                budget -= count;
                if (budget < 0) throw new RejectException("archive expands to more than the allowed size");
                return true;
            }
            public void Must(byte[] buf, int count) { if (!Read(buf, count)) throw new RejectException("archive is truncated (ends inside an entry)"); }
            public byte[] Data(long size)
            {
                byte[] d = new byte[size];
                Must(d, (int)size);
                Pad(size);
                return d;
            }
            public void Pad(long size)
            {
                int pad = (int)((512 - (size % 512)) % 512);
                if (pad > 0) Must(new byte[pad], pad);
            }
            public void Copy(long size, Stream outp)
            {
                byte[] buf = new byte[65536];
                long left = size;
                while (left > 0)
                {
                    int n = (int)Math.Min(left, buf.Length);
                    Must(buf, n);
                    if (outp != null) outp.Write(buf, 0, n);
                    left -= n;
                }
                Pad(size);
            }
        }

        static bool IsZero(byte[] b) { foreach (byte x in b) if (x != 0) return false; return true; }

        static string CStr(byte[] b, int off, int len)
        {
            int end = off;
            while (end < off + len && b[end] != 0) end++;
            for (int i = off; i < end; i++)
                if (b[i] < 0x20 || b[i] > 0x7e) throw new RejectException("a header name has control or non-ASCII bytes");
            return Encoding.ASCII.GetString(b, off, end - off);
        }

        static long Octal(byte[] b, int off, int len, string what)
        {
            if ((b[off] & 0x80) != 0) throw new RejectException("binary-encoded " + what + " field (not supported)");
            int i = off, end = off + len;
            while (i < end && b[i] == (byte)' ') i++;
            long v = 0; int digits = 0;
            while (i < end && b[i] >= (byte)'0' && b[i] <= (byte)'7')
            {
                if (v > (long.MaxValue >> 3)) throw new RejectException(what + " field overflows");
                v = (v << 3) + (b[i] - '0'); i++; digits++;
            }
            for (; i < end; i++) if (b[i] != 0 && b[i] != (byte)' ') throw new RejectException("malformed " + what + " field");
            return v;
        }

        static bool ChecksumOk(byte[] h)
        {
            long stored = Octal(h, 148, 8, "checksum");
            long u = 0, sgn = 0;
            for (int i = 0; i < 512; i++)
            {
                int c = (i >= 148 && i < 156) ? 32 : h[i];
                u += c; sgn += (i >= 148 && i < 156) ? 32 : (sbyte)h[i];
            }
            return stored == u || stored == sgn;
        }

        static bool Magic(byte[] h, string m)
        {
            for (int i = 0; i < m.Length; i++) if (h[257 + i] != (byte)m[i]) return false;
            return true;
        }

        static void ParsePax(byte[] d, ref string path, ref long size)
        {
            int pos = 0;
            while (pos < d.Length)
            {
                int sp = pos; long len = 0;
                while (sp < d.Length && d[sp] >= (byte)'0' && d[sp] <= (byte)'9' && sp - pos < 9) { len = len * 10 + (d[sp] - '0'); sp++; }
                if (sp >= d.Length || d[sp] != (byte)' ' || len <= sp - pos + 1 || pos + len > d.Length || d[pos + len - 1] != (byte)'\n')
                    throw new RejectException("malformed pax extended header");
                string rec = Encoding.UTF8.GetString(d, sp + 1, (int)(pos + len - 1 - (sp + 1)));
                int eq = rec.IndexOf('=');
                if (eq <= 0) throw new RejectException("malformed pax record");
                string key = rec.Substring(0, eq), val = rec.Substring(eq + 1);
                if (key == "path") path = val;
                else if (key == "size")
                {
                    long v;
                    if (!long.TryParse(val, System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out v)) throw new RejectException("malformed pax size");
                    size = v;
                }
                else if (key.StartsWith("GNU.sparse")) throw new RejectException("sparse files are not allowed");
                pos += (int)len;
            }
        }

        static string Kind(char t)
        {
            switch (t)
            {
                case '1': return "hard link";
                case '2': return "symbolic link";
                case '3': return "character device";
                case '4': return "block device";
                case '6': return "named pipe";
                case '7': return "contiguous file";
                case 'g': return "global pax header";
                case 'K': return "long link name";
                case 'S': return "sparse file";
                default: return "entry of type '" + (t >= ' ' && t < 127 ? t.ToString() : "?") + "'";
            }
        }

        // Lists (extractRoot null) or lists and extracts (extractRoot = an empty folder) a .tgz.
        public static List<Entry> Process(string archivePath, string extractRoot, long maxExpanded, int maxEntries)
        {
            List<Entry> entries = new List<Entry>();
            Dictionary<string, bool> seen = new Dictionary<string, bool>(StringComparer.OrdinalIgnoreCase); // name -> is folder
            // (PowerShell passes $null for a string as "", so both mean "list only")
            string rootFull = string.IsNullOrEmpty(extractRoot) ? null : Path.GetFullPath(extractRoot).TrimEnd('\\') + "\\";
            long total = 0; int headers = 0;
            byte[] h = new byte[512];
            try
            {
                using (FileStream fs = new FileStream(archivePath, FileMode.Open, FileAccess.Read, FileShare.Read))
                {
                    if (fs.ReadByte() != 0x1f || fs.ReadByte() != 0x8b) throw new RejectException("not a gzip file");
                    fs.Position = 0;
                    using (GZipStream gz = new GZipStream(fs, CompressionMode.Decompress))
                    {
                        Reader rd = new Reader(gz, maxExpanded + HeaderBudget);
                        string longName = null, paxPath = null; long paxSize = -1; bool pending = false;
                        while (true)
                        {
                            if (!rd.Read(h, 512)) throw new RejectException("archive is truncated (no end-of-archive marker)");
                            if (IsZero(h))
                            {
                                if (!rd.Read(h, 512) || !IsZero(h)) throw new RejectException("archive end marker is incomplete (truncated?)");
                                if (pending) throw new RejectException("archive ends right after an extended header");
                                byte[] rest = new byte[65536]; long restTotal = 0; int got;
                                while ((got = gz.Read(rest, 0, rest.Length)) > 0)
                                {
                                    restTotal += got;
                                    if (restTotal > 1024 * 1024) throw new RejectException("too much data after the end of the archive");
                                    for (int i = 0; i < got; i++) if (rest[i] != 0) throw new RejectException("data after the end of the archive");
                                }
                                break;
                            }
                            if (++headers > maxEntries * 3) throw new RejectException("too many headers");
                            if (!ChecksumOk(h)) throw new RejectException("a header checksum is wrong (corrupt archive)");
                            bool posix = Magic(h, "ustar\0"), gnu = Magic(h, "ustar  \0");
                            if (!posix && !gnu) throw new RejectException("not a ustar / pax / GNU tar header");
                            char type = (char)h[156];
                            long size = Octal(h, 124, 12, "size");
                            long mtime = Octal(h, 136, 12, "mtime");
                            string name = CStr(h, 0, 100);
                            if (posix) { string prefix = CStr(h, 345, 155); if (prefix.Length > 0) name = prefix + "/" + name; }

                            if (type == 'x' || type == 'L')
                            {
                                if (pending) throw new RejectException("two extended headers in a row");
                                if (size < 1 || size > 65536) throw new RejectException("extended header of a strange size");
                                byte[] d = rd.Data(size);
                                if (type == 'x') ParsePax(d, ref paxPath, ref paxSize);
                                else
                                {
                                    int end = 0;
                                    while (end < d.Length && d[end] != 0) end++;
                                    for (int i = 0; i < end; i++) if (d[i] < 0x20 || d[i] > 0x7e) throw new RejectException("a long name has control or non-ASCII bytes");
                                    longName = Encoding.ASCII.GetString(d, 0, end);
                                }
                                pending = true;
                                continue;
                            }
                            if (type != '0' && type != '\0' && type != '5')
                                throw new RejectException("entry '" + Show(name) + "' is a " + Kind(type) + "; only plain files and folders are allowed");
                            if (longName != null) name = longName;
                            if (paxPath != null) name = paxPath;
                            if (paxSize >= 0) size = paxSize;
                            longName = null; paxPath = null; paxSize = -1; pending = false;

                            bool isDir = type == '5';
                            if (isDir)
                            {
                                if (size != 0) throw new RejectException("folder entry with data: " + Show(name));
                                if (name.EndsWith("/")) name = name.Substring(0, name.Length - 1);
                            }
                            else if (name.EndsWith("/")) throw new RejectException("file entry with a folder name: " + Show(name));
                            CheckName(name);
                            if (entries.Count >= maxEntries) throw new RejectException("more than " + maxEntries + " entries");
                            if (!isDir)
                            {
                                total += size;
                                if (total > maxExpanded) throw new RejectException("archive expands to more than " + maxExpanded + " bytes");
                            }

                            // A name may not be used twice (case-insensitively, as on Windows) or be
                            // both a file and a folder.
                            string[] parts = name.Split('/');
                            string acc = "";
                            for (int i = 0; i < parts.Length - 1; i++)
                            {
                                acc = i == 0 ? parts[0] : acc + "/" + parts[i];
                                bool wasDir;
                                if (seen.TryGetValue(acc, out wasDir)) { if (!wasDir) throw new RejectException("used as both a file and a folder: " + Show(acc)); }
                                else seen[acc] = true;
                            }
                            bool prevDir;
                            if (seen.TryGetValue(name, out prevDir))
                            {
                                if (!isDir || !prevDir) throw new RejectException("name appears twice (case-insensitively): " + Show(name));
                            }
                            else seen[name] = isDir;

                            Entry e = new Entry(); e.Name = name; e.IsDir = isDir; e.Size = isDir ? 0 : size;
                            entries.Add(e);

                            if (rootFull == null) { rd.Copy(isDir ? 0 : size, null); continue; }
                            string full = Path.GetFullPath(rootFull + name.Replace('/', '\\'));
                            if (!full.StartsWith(rootFull, StringComparison.OrdinalIgnoreCase)) throw new RejectException("path leaves the staging folder: " + Show(name));
                            if (isDir) { Directory.CreateDirectory(full); continue; }
                            Directory.CreateDirectory(Path.GetDirectoryName(full));
                            using (FileStream o = new FileStream(full, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                                rd.Copy(size, o);
                            // keep the build's times: the server serves foo.br / foo.gz only when
                            // they are not older than foo, and its ETags use the time
                            if (mtime > 0 && mtime < 32503680000L)
                                File.SetLastWriteTimeUtc(full, new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc).AddSeconds(mtime));
                        }
                    }
                }
            }
            catch (InvalidDataException ex) { throw new RejectException("not a valid gzip stream: " + ex.Message); }
            catch (EndOfStreamException) { throw new RejectException("archive is truncated"); }

            bool index = false, serve = false;
            foreach (Entry e in entries)
            {
                if (e.IsDir) continue;
                if (e.Name == "dist/index.html") index = true;
                if (e.Name == "dist-server/serve.mjs") serve = true;
            }
            if (!index) throw new RejectException("dist/index.html is missing");
            if (!serve) throw new RejectException("dist-server/serve.mjs is missing");
            return entries;
        }

        // The extracted tree must hold exactly the archive's files (same sizes) and folders, and
        // nothing that is a link, junction or other reparse point.
        public static int VerifyTree(string root, List<Entry> entries)
        {
            Dictionary<string, long> files = new Dictionary<string, long>(StringComparer.OrdinalIgnoreCase);
            HashSet<string> dirs = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (Entry e in entries)
            {
                string[] parts = e.Name.Split('/');
                string acc = "";
                for (int i = 0; i < parts.Length - (e.IsDir ? 0 : 1); i++) { acc = i == 0 ? parts[0] : acc + "/" + parts[i]; dirs.Add(acc); }
                if (!e.IsDir) files[e.Name] = e.Size;
            }
            string rootFull = Path.GetFullPath(root).TrimEnd('\\');
            int found = 0;
            Stack<DirectoryInfo> todo = new Stack<DirectoryInfo>();
            DirectoryInfo top = new DirectoryInfo(rootFull);
            if ((top.Attributes & FileAttributes.ReparsePoint) != 0) throw new RejectException("staging folder is a reparse point");
            todo.Push(top);
            while (todo.Count > 0)
            {
                DirectoryInfo d = todo.Pop();
                foreach (FileSystemInfo i in d.GetFileSystemInfos())
                {
                    string rel = i.FullName.Substring(rootFull.Length + 1).Replace('\\', '/');
                    if ((i.Attributes & FileAttributes.ReparsePoint) != 0) throw new RejectException("extracted tree contains a link: " + Show(rel));
                    if ((i.Attributes & FileAttributes.Directory) != 0)
                    {
                        if (!dirs.Contains(rel)) throw new RejectException("unexpected folder after extraction: " + Show(rel));
                        todo.Push((DirectoryInfo)i);
                    }
                    else
                    {
                        long size;
                        if (!files.TryGetValue(rel, out size)) throw new RejectException("unexpected file after extraction: " + Show(rel));
                        if (((FileInfo)i).Length != size) throw new RejectException("size differs after extraction: " + Show(rel));
                        found++;
                    }
                }
            }
            if (found != files.Count) throw new RejectException("extracted " + found + " files, the archive lists " + files.Count);
            return found;
        }
    }
}
'@

function Get-Reject($err) {
  $e = $err.Exception
  while ($e) {
    if ($e.GetType().FullName -eq 'BoltyardDeploy.RejectException') { return $e.Message }
    $e = $e.InnerException
  }
  return $null
}

# ---------------------------------------------------------------- HTTP (no proxy, short timeouts)
function Get-Http([string]$path) {
  $r = @{ Kind = 'error'; Status = 0; Bytes = [byte[]]@(); Text = ''; Error = '' }
  $resp = $null
  try {
    $req = [Net.HttpWebRequest]::Create($HealthBase.TrimEnd('/') + $path)
    $req.Proxy = $null; $req.Timeout = 5000; $req.ReadWriteTimeout = 5000; $req.KeepAlive = $false
    $resp = $req.GetResponse()
  } catch {
    $e = $_.Exception
    while ($e -and -not ($e -is [Net.WebException])) { $e = $e.InnerException }
    if ($e -and $e.Response) { $resp = $e.Response }
    elseif ($e -and $e.Status -eq [Net.WebExceptionStatus]::ConnectFailure) { $r.Kind = 'refused'; $r.Error = 'connection refused'; return $r }
    else { $r.Error = if ($e) { [string]$e.Status } else { $_.Exception.Message }; return $r }
  }
  try {
    $r.Status = [int]$resp.StatusCode
    $ms = New-Object IO.MemoryStream
    $st = $resp.GetResponseStream()
    $buf = New-Object byte[] 65536
    while (($n = $st.Read($buf, 0, $buf.Length)) -gt 0) { $ms.Write($buf, 0, $n); if ($ms.Length -gt 4MB) { break } }
    $r.Bytes = $ms.ToArray()
    $r.Text = [Text.Encoding]::UTF8.GetString($r.Bytes)
    $r.Kind = 'http'
  } catch { $r.Kind = 'error'; $r.Error = $_.Exception.Message } finally { $resp.Close() }
  return $r
}

# Players gate: deploy only when /healthz says nobody is connected, or the server is not
# running at all (connection refused). Anything else (timeout, no JSON, no clients count) = doubt.
function Assert-NoPlayers([string]$when) {
  $h = Get-Http '/healthz'
  if ($h.Kind -eq 'refused') { $S.Health = "server not answering ($when): connection refused"; Log $S.Health; return }
  if ($h.Kind -ne 'http') { $S.Health = "health check failed ($when): $($h.Error)"; Stop-Here 'refused-health' "$($S.Health); not deployed, nothing touched" }
  $S.Health = "healthz ($when): $($h.Status) $($h.Text)"
  Log $S.Health
  $j = $null
  try { $j = $h.Text | ConvertFrom-Json } catch { }
  if ($null -eq $j -or -not ($j.PSObject.Properties.Name -contains 'clients') -or -not ($j.clients -is [int] -or $j.clients -is [long])) {
    Stop-Here 'refused-health' "health answer has no clients count ($when); not deployed, nothing touched"
  }
  if ($j.clients -gt 0) { Stop-Here 'refused-players' "$($j.clients) player(s) connected ($when); not deployed, nothing touched" }
}

function Test-Healthy([string]$indexPath) {
  $h = Get-Http '/healthz'
  if ($h.Kind -ne 'http' -or $h.Status -ne 200) { return "healthz: $($h.Status) $($h.Error)" }
  $j = $null; try { $j = $h.Text | ConvertFrom-Json } catch { }
  if ($null -eq $j -or -not $j.PSObject.Properties['ok'] -or $j.ok -ne $true) { return "healthz not ok: $($h.Text)" }
  $c = Get-Http '/config.json'
  if ($c.Kind -ne 'http' -or $c.Status -ne 200) { return "config.json: $($c.Status) $($c.Error)" }
  try { $null = $c.Text | ConvertFrom-Json } catch { return 'config.json is not JSON' }
  # The page must be the build on disk (proves the old process is not the one answering).
  $p = Get-Http '/'
  if ($p.Kind -ne 'http' -or $p.Status -ne 200) { return "/: $($p.Status) $($p.Error)" }
  $want = [IO.File]::ReadAllBytes($indexPath)
  if ([Convert]::ToBase64String($p.Bytes) -ne [Convert]::ToBase64String($want)) { return '/ does not serve the index.html on disk' }
  $S.Health = "healthz: $($h.Text); config.json: $($c.Text)"
  return $null
}

function Wait-Healthy([string]$indexPath) {
  Start-Sleep -Seconds $StartWaitSeconds
  $why = 'not checked'
  for ($i = 1; $i -le $HealthRetries; $i++) {
    $why = Test-Healthy $indexPath
    if ($null -eq $why) { Log "healthy (try $i): $($S.Health)"; return $true }
    Log "not healthy yet (try $i/$HealthRetries): $why"
    Start-Sleep -Seconds $HealthDelaySeconds
  }
  $S.Health = "unhealthy: $why"
  return $false
}

# ---------------------------------------------------------------- server control
function Stop-GameServer {
  if ($TestMode) { Log "TEST: would stop task $TaskName and node running $ServeMjs"; [IO.File]::AppendAllText((Join-Path $DeployRoot 'test-actions.log'), "stop`r`n"); return }
  Log "stopping task $TaskName"
  Stop-ScheduledTask -TaskName $TaskName
  # The task runs run.cmd; node is its child. Only node processes running THIS server's
  # serve.mjs are stopped (not other node processes that merely mention boltyard).
  for ($i = 0; $i -lt 20; $i++) {
    $procs = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.IndexOf($ServeMjs, [StringComparison]::OrdinalIgnoreCase) -ge 0 })
    if ($procs.Count -eq 0 -and (Get-Http '/healthz').Kind -eq 'refused') { Log 'server stopped'; return }
    foreach ($p in $procs) { Log "stopping node pid $($p.ProcessId)"; Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
    Start-Sleep -Seconds 1
  }
  throw 'the game server did not stop within 20 s'
}

function Start-GameServer {
  if ($TestMode) { Log "TEST: would start task $TaskName"; [IO.File]::AppendAllText((Join-Path $DeployRoot 'test-actions.log'), "start`r`n"); return }
  # The Boltyard task restarts itself after a failure; if it brought node back during the
  # swap, that process would run the old server code behind the new page. Stop it first, so
  # the server that answers the health check was started after the swap.
  $back = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.IndexOf($ServeMjs, [StringComparison]::OrdinalIgnoreCase) -ge 0 })
  if ($back.Count -gt 0 -or (Get-ScheduledTask -TaskName $TaskName).State -eq 'Running') {
    Log 'the server came back during the swap; stopping it again before the start'
    Stop-GameServer
  }
  Log "starting task $TaskName"
  Start-ScheduledTask -TaskName $TaskName
}

# ---------------------------------------------------------------- moves with undo
$Done = New-Object System.Collections.ArrayList
function Move-Step([string]$from, [string]$to) {
  for ($i = 1; ; $i++) {
    try { [IO.Directory]::Move($from, $to); break }
    catch { if ($i -ge 5) { throw "move $from -> $to failed: $($_.Exception.Message)" }; Start-Sleep -Seconds 1 }
  }
  [void]$Done.Add(@($from, $to))
  Log "moved $from -> $to"
}

function Undo-Moves {
  $ok = $true
  for ($k = $Done.Count - 1; $k -ge 0; $k--) {
    $from = $Done[$k][0]; $to = $Done[$k][1]
    $moved = $false
    for ($i = 1; $i -le 5 -and -not $moved; $i++) {
      try { [IO.Directory]::Move($to, $from); $moved = $true; Log "moved back $to -> $from" }
      catch { Start-Sleep -Seconds 1 }
    }
    if (-not $moved) { $ok = $false; Log "COULD NOT move back $to -> $from" }
  }
  $Done.Clear()
  return $ok
}

# Installed files must carry exactly the permissions a new file in C:\boltyard gets (today:
# User + LOCAL SERVICE read, SYSTEM + Administrators full). A move keeps the staging folder's
# permissions, so they are reset to "inherit only" and then checked.
function Reset-Acl([string]$path) {
  if (-not (Test-Path -LiteralPath $path)) { return }
  $out = & "$env:SystemRoot\System32\icacls.exe" $path /reset /T /C /Q 2>&1 | Out-String
  if ($LASTEXITCODE -ne 0) { throw "icacls /reset $path failed: $out" }
  $items = @(Get-Item -LiteralPath $path -Force) + @(Get-ChildItem -LiteralPath $path -Recurse -Force)
  foreach ($it in $items) {
    $acl = Get-Acl -LiteralPath $it.FullName
    if ($acl.AreAccessRulesProtected -or @($acl.Access | Where-Object { -not $_.IsInherited }).Count -gt 0) {
      throw "permissions of $($it.FullName) are not purely inherited after the reset"
    }
  }
  Log "permissions reset to inherited: $path ($($items.Count) items)"
}

function Find-BuildId([string]$dist) {
  $assets = Join-Path $dist 'assets'
  if (-not (Test-Path -LiteralPath $assets)) { return $null }
  $m = Get-ChildItem -LiteralPath $assets -Filter *.js -File | Select-String -Pattern '[`''"]((?:[0-9a-f]{7,40}\+?|nogit) \d{4}-\d{2}-\d{2})[`''"]' -List | Select-Object -First 1
  if ($m) { return $m.Matches[0].Groups[1].Value }
  return $null
}

function Write-Status {
  $o = [ordered]@{
    startedAt       = $StartedAt.ToString('yyyy-MM-ddTHH:mm:ss.fffZ')
    time            = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ss.fffZ')
    result          = $S.Result
    reason          = $S.Reason
    buildId         = $S.BuildId
    previousBuildId = $S.PreviousBuildId
    archiveSha256   = $S.Sha256
    archiveBytes    = $S.Bytes
    health          = $S.Health
    log             = $LogFile
  }
  $json = $o | ConvertTo-Json
  # Replace(): PowerShell passes $null to a .NET string parameter as "" ("The path is not of a
  # legal form"), so the no-backup argument must be [NullString]::Value.
  $tmp = "$StatusFile.tmp"
  [IO.File]::WriteAllText($tmp, $json, (New-Object Text.UTF8Encoding $false))
  for ($i = 1; ; $i++) {
    try {
      if (Test-Path -LiteralPath $StatusFile) { [IO.File]::Replace($tmp, $StatusFile, [NullString]::Value) } else { [IO.File]::Move($tmp, $StatusFile) }
      break
    } catch { if ($i -ge 10) { throw }; Start-Sleep -Milliseconds 300 }
  }
}

# ================================================================ main
foreach ($d in $Incoming, $LogDir, $Staging) {
  if (-not (Test-Path -LiteralPath $d -PathType Container)) { Write-Host "agent-deploy: $d is missing (run setup-agent-deploy.ps1)"; exit 5 }
}
if ($TestMode -and [Security.Principal.WindowsIdentity]::GetCurrent().IsSystem) { Write-Host 'agent-deploy: -TestMode is for tests, not for the SYSTEM task'; exit 5 }

$lock = $null
try { $lock = [IO.File]::Open($LockFile, 'OpenOrCreate', 'ReadWrite', 'None') }
catch { Log 'another deploy is running; this run exits without doing anything'; exit 0 }

$keepRunDir = $false
try {
  Log "agent-deploy start: drop=$Drop server=$ServerRoot health=$HealthBase task=$TaskName$(if ($TestMode) { ' TESTMODE' })"
  if (Test-Path -LiteralPath $Journal) {
    Stop-Here 'failed' "an earlier deploy was interrupted during the swap ($Journal). An administrator must check $ServerRoot (dist, dist-server, previous) and the run folder named in the journal, then delete the journal. Nothing done."
  }
  if (-not $TestMode) {
    if (-not (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue)) { Stop-Here 'failed' "scheduled task $TaskName not found; nothing done" }
  }
  if (-not (Test-Path -LiteralPath $Drop)) { Stop-Here 'nothing' 'no archive in incoming' }

  Add-Type -TypeDefinition $Code -Language CSharp
  New-Item -ItemType Directory -Path $RunDir | Out-Null
  $archive = Join-Path $RunDir 'build.tgz'

  # 3. consume the drop
  try { $c = [BoltyardDeploy.DropFile]::Consume($Drop, $archive, $MaxArchiveBytes) }
  catch { $r = Get-Reject $_; if ($r) { Stop-Here 'rejected' $r }; throw }
  if (-not $c.Deleted) { Log "WARNING: could not delete the drop: $($c.DeleteError)" } else { Log 'drop consumed (removed from incoming)' }
  if ($c.TooBig) { Stop-Here 'rejected' "archive larger than $MaxArchiveBytes bytes" }
  $S.Bytes = $c.Bytes
  $S.Sha256 = (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant()
  Log "archive: $($c.Bytes) bytes, sha256 $($S.Sha256)"
  if ($c.Bytes -lt $MinArchiveBytes) { Stop-Here 'rejected' "archive is only $($c.Bytes) bytes (minimum $MinArchiveBytes)" }

  # 4. players
  Assert-Time 'players check'
  Assert-NoPlayers 'before checking'

  # 5. check, extract, check again
  Assert-Time 'archive check'
  try {
    $listed = [BoltyardDeploy.Tar]::Process($archive, $null, $MaxExpandedBytes, $MaxEntries)
    Log "archive listing ok: $($listed.Count) entries"
    $new = Join-Path $RunDir 'new'
    New-Item -ItemType Directory -Path $new | Out-Null
    $extracted = [BoltyardDeploy.Tar]::Process($archive, $new, $MaxExpandedBytes, $MaxEntries)
    if ($extracted.Count -ne $listed.Count) { Stop-Here 'rejected' 'archive read differently the second time' }
    $n = [BoltyardDeploy.Tar]::VerifyTree($new, $extracted)
    Log "extracted and verified: $n files"
  } catch { $r = Get-Reject $_; if ($r) { Stop-Here 'rejected' $r }; throw }
  $S.BuildId = Find-BuildId (Join-Path $new 'dist')
  $S.PreviousBuildId = Find-BuildId (Join-Path $ServerRoot 'dist')
  Log "build id: new=$($S.BuildId) running=$($S.PreviousBuildId)"
  if ([IO.Path]::GetPathRoot([IO.Path]::GetFullPath($new)) -ne [IO.Path]::GetPathRoot([IO.Path]::GetFullPath($ServerRoot))) {
    Stop-Here 'failed' 'staging and the server folder are on different drives (moves would not be renames); nothing touched'
  }

  # 6. swap
  Assert-Time 'swap'
  Assert-NoPlayers 'just before the restart'
  $prevDir = Join-Path $ServerRoot 'previous'
  $oldPrev = Join-Path $RunDir 'old-previous'
  New-Item -ItemType Directory -Path $oldPrev | Out-Null
  if (-not (Test-Path -LiteralPath $prevDir)) { New-Item -ItemType Directory -Path $prevDir | Out-Null; Log "created $prevDir" }
  $plan = @()
  foreach ($n in 'dist', 'dist-server') {
    if (Test-Path -LiteralPath (Join-Path $prevDir $n)) { $plan += , @((Join-Path $prevDir $n), (Join-Path $oldPrev $n)) }
  }
  foreach ($n in 'dist', 'dist-server') {
    if (Test-Path -LiteralPath (Join-Path $ServerRoot $n)) { $plan += , @((Join-Path $ServerRoot $n), (Join-Path $prevDir $n)) }
  }
  foreach ($n in 'dist', 'dist-server') { $plan += , @((Join-Path $new $n), (Join-Path $ServerRoot $n)) }
  [IO.File]::WriteAllText($Journal, (@{ runDir = $RunDir; started = $StartedAt.ToString('o'); moves = $plan } | ConvertTo-Json -Depth 4))
  $keepRunDir = $true

  $swapError = $null
  try {
    Stop-GameServer
    foreach ($m in $plan) { Move-Step $m[0] $m[1] }
    Reset-Acl (Join-Path $ServerRoot 'dist')
    Reset-Acl (Join-Path $ServerRoot 'dist-server')
  } catch { $swapError = $_.Exception.Message; Log "swap failed: $swapError" }

  $healthy = $false
  if (-not $swapError) {
    Start-GameServer
    $healthy = Wait-Healthy (Join-Path $ServerRoot 'dist\index.html')
  }
  if ($healthy) {
    Remove-Item -LiteralPath $Journal -Force
    $keepRunDir = $false
    $S.Result = 'deployed'; $S.Reason = "build $($S.BuildId) installed; the build before it is in $prevDir"
  } else {
    # 7. roll back: the failed build goes back to the run folder, the old build and the older
    # previous return to where they were.
    $why = if ($swapError) { "swap failed: $swapError" } else { $S.Health }
    Log "rolling back ($why)"
    try { if (-not $swapError) { Stop-GameServer } } catch { Log "stop before rollback: $($_.Exception.Message)" }
    $back = Undo-Moves
    if ($back) {
      try { Reset-Acl (Join-Path $ServerRoot 'dist'); Reset-Acl (Join-Path $ServerRoot 'dist-server') } catch { Log $_.Exception.Message }
      Remove-Item -LiteralPath $Journal -Force
    }
    Start-GameServer
    $again = Wait-Healthy (Join-Path $ServerRoot 'dist\index.html')
    if ($back -and $again) {
      $keepRunDir = $false
      $S.Result = 'rolled-back'; $S.Reason = "new build $($S.BuildId) not installed ($why); the old build is in place and healthy"
    } elseif ($back) {
      $keepRunDir = $false
      $S.Result = 'failed'; $S.Reason = "new build did not come up ($why); old build moved back but the server is still not healthy ($($S.Health))"
    } else {
      $S.Result = 'failed'; $S.Reason = "new build did not come up ($why) and moving the old build back failed; see $LogFile, journal $Journal, run folder $RunDir"
    }
  }
} catch [System.OperationCanceledException] {
  # Stop-Here: result and reason already set
} catch {
  $S.Result = 'failed'
  $S.Reason = "unexpected error: $($_.Exception.Message)" + $(if ($keepRunDir) { " (swap journal kept: $Journal)" } else { ' (before the swap; server untouched)' })
} finally {
  Log "RESULT: $($S.Result) - $($S.Reason)"
  try { Write-Status } catch { Log "could not write status.json: $($_.Exception.Message)" }
  if (-not $keepRunDir -and (Test-Path -LiteralPath $RunDir)) {
    try { [IO.Directory]::Delete($RunDir, $true) } catch { Log "could not remove $RunDir : $($_.Exception.Message)" }
  }
  try {
    Get-ChildItem -LiteralPath $LogDir -Filter 'deploy-*.log' -File | Sort-Object Name -Descending | Select-Object -Skip $KeepLogs | Remove-Item -Force
  } catch { }
  if ($lock) { $lock.Dispose() }
}
$codes = @{ deployed = 0; nothing = 0; 'refused-players' = 2; 'refused-health' = 2; rejected = 3; 'rolled-back' = 4; failed = 5 }
exit $codes[$S.Result]
