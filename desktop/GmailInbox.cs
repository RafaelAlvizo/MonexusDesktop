using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Mail;
using System.Net.Security;
using System.Net.Sockets;
using System.Security.Authentication;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Win32;

// Credentials stay in the Windows account. Message bodies cross only the local workspace bridge.
internal static class GmailInbox {
    const string Server = "imap.gmail.com";
    const string KeyPath = @"Software\Monexus\Gmail";
    static readonly Encoding Utf8 = Encoding.UTF8;
    static string Header(string text,string field) {
        var match=Regex.Match(text,"^"+field+@":[ \t]*([^\r\n]*)",RegexOptions.IgnoreCase|RegexOptions.Multiline);
        return Regex.Replace(match.Groups[1].Value.Trim(),@"=\?([^? ]+)\?([bq])\?([^?]*)\?=",m=>{
            try {
                byte[] bytes;
                if(m.Groups[2].Value.Equals("B",StringComparison.OrdinalIgnoreCase)) bytes=Convert.FromBase64String(m.Groups[3].Value);
                else bytes=Encoding.GetEncoding(28591).GetBytes(Regex.Replace(m.Groups[3].Value.Replace('_',' '),@"=([0-9a-fA-F]{2})",
                    x=>((char)Convert.ToInt32(x.Groups[1].Value,16)).ToString()));
                return Encoding.GetEncoding(m.Groups[1].Value).GetString(bytes);
            } catch(ArgumentException) { return m.Value; } catch(FormatException) { return m.Value; }
        },RegexOptions.IgnoreCase);
    }
    static string Line(Stream input) {
        using(var bytes=new MemoryStream()) {
            for(int i=0;i<65536;i++){
                int b=input.ReadByte();
                if(b<0) throw new EndOfStreamException();
                if(b==10) return Utf8.GetString(bytes.ToArray()).TrimEnd('\r');
                bytes.WriteByte((byte)b);
            }
        }
        throw new InvalidDataException("Gmail sent an oversized response.");
    }
    const int MaxMessage = 40 * 1024 * 1024;
    static string Field(Dictionary<string,object> fields,string name) {
        object value;
        return fields.TryGetValue(name,out value) ? Convert.ToString(value,CultureInfo.InvariantCulture) : "";
    }
    static uint Number(string value) {
        uint n;
        if(!uint.TryParse(value,NumberStyles.None,CultureInfo.InvariantCulture,out n) || n==0)
            throw new ArgumentException("Reopen the mailbox and select the message again.");
        return n;
    }
    static void Command(Stream input,Stream output,string tag,string cmd,int maxLiteral,Action<string,byte[]> receive) {
        var line=Utf8.GetBytes(tag+" "+cmd+"\r\n");
        output.Write(line,0,line.Length);output.Flush();
        for(int i=0;i<5000;i++) {
            string reply=Line(input);
            if(reply.StartsWith(tag+" ",StringComparison.Ordinal)) {
                if(reply.StartsWith(tag+" OK",StringComparison.OrdinalIgnoreCase)) return;
                throw new IOException(tag=="login" ? "Gmail declined the sign-in. Check the app password and IMAP access." : "Gmail could not complete the mailbox request.");
            }
            byte[] data=null;
            var literal=Regex.Match(reply,@"\{(\d+)\}$");
            if(literal.Success) {
                var length=uint.Parse(literal.Groups[1].Value,CultureInfo.InvariantCulture);
                if(length>maxLiteral) throw new InvalidDataException("This message is too large to open here. Use Open in Gmail.");
                data=new byte[length];
                for(int offset=0;offset<data.Length;) {
                    int got=input.Read(data,offset,data.Length-offset);
                    if(got==0) throw new EndOfStreamException();offset+=got;
                }
                reply+=" "+Line(input);
            }
            if(receive!=null) receive(reply,data);
        }
        throw new IOException("Gmail did not finish its response.");
    }
    internal static object Mailbox(Stream input,Stream output,string email,string password,string action,Dictionary<string,object> fields) {
        if(!Line(input).StartsWith("* OK",StringComparison.OrdinalIgnoreCase)) throw new IOException("Gmail is unavailable.");
        Command(input,output,"login","LOGIN \""+email+"\" \""+password+"\"",0,null);
        string folder=Field(fields,"folder")=="sent" ? "sent" : "inbox", mailbox="INBOX";
        if(folder=="sent") {
            mailbox=null;
            Command(input,output,"folders","LIST \"\" \"*\"",0,(line,bytes)=>{
                var m=Regex.Match(line,@"^\* LIST \(([^)]*)\) (?:NIL|""[^""]*"") (""(?:\\.|[^""\\])*""|[^\s{}]+)$",RegexOptions.IgnoreCase);
                if(m.Success && Regex.IsMatch(m.Groups[1].Value,@"(?:^| )\\Sent(?: |$)",RegexOptions.IgnoreCase))
                    mailbox=m.Groups[2].Value;
            });
            if(mailbox==null) throw new IOException("The Sent folder is unavailable in Gmail IMAP settings.");
        }
        uint count=0;string validity="";
        Command(input,output,"select",(action=="read" ? "SELECT " : "EXAMINE ")+mailbox,0,(line,bytes)=>{
            var exists=Regex.Match(line,@"^\* (\d+) EXISTS$",RegexOptions.IgnoreCase);
            if(exists.Success) count=uint.Parse(exists.Groups[1].Value,CultureInfo.InvariantCulture);
            var v=Regex.Match(line,@"\[UIDVALIDITY (\d+)\]",RegexOptions.IgnoreCase);
            if(v.Success) validity=v.Groups[1].Value;
        });
        if(action=="read") {
            var uid=Number(Field(fields,"uid"));
            if(validity=="" || validity!=Field(fields,"validity")) throw new IOException("The mailbox changed. Refresh it and reopen the message.");
            byte[] raw=null;
            Command(input,output,"read","UID FETCH "+uid+" (UID BODY[])",MaxMessage,(line,data)=>{
                var actual=Regex.Match(line,@"\bUID (\d+)\b",RegexOptions.IgnoreCase);
                if(data!=null && actual.Success && actual.Groups[1].Value==uid.ToString(CultureInfo.InvariantCulture)) raw=data;
            });
            if(raw==null)throw new IOException("This message is no longer in the mailbox.");
            return new {email,raw=Convert.ToBase64String(raw)};
        }
        var rows=new List<object>();string before=Field(fields,"before");
        uint end=before=="" ? count : Math.Min(count,Number(before)), start=end>24 ? end-24 : 1;
        if(end>0)Command(input,output,"list","FETCH "+start+":"+end+" (UID X-GM-THRID FLAGS BODY.PEEK[HEADER.FIELDS (FROM TO SUBJECT DATE)]<0.32768>)",32768,(line,data)=>{
            if(data==null)return;
            var uid=Regex.Match(line,@"\bUID (\d+)\b",RegexOptions.IgnoreCase);
            var thread=Regex.Match(line,@"\bX-GM-THRID (\d+)\b",RegexOptions.IgnoreCase);
            if(!uid.Success || !thread.Success)return;
            string headers=Regex.Replace(Utf8.GetString(data),@"\r?\n[ \t]+"," ");
            rows.Add(new {uid=uid.Groups[1].Value,id=ulong.Parse(thread.Groups[1].Value,CultureInfo.InvariantCulture).ToString("x"),
                subject=Header(headers,"Subject"),from=Header(headers,"From"),to=Header(headers,"To"),date=Header(headers,"Date"),
                unread=!Regex.IsMatch(line,@"FLAGS \([^)]*\\Seen\b",RegexOptions.IgnoreCase)});
        });
        rows.Reverse();return new {email,folder,validity,rows,older=start-1,total=count};
    }
    internal static MailMessage Compose(string email,Dictionary<string,object> fields) {
        var message=new MailMessage();
        try {
            string to=Field(fields,"to"),subject=Field(fields,"subject"),body=Field(fields,"body"),parent=Field(fields,"parent");
            if(to.Length>2048 || subject.Length>500 || Regex.IsMatch(to+subject,@"[\r\n]") ||
                body.Length>250000 || String.IsNullOrWhiteSpace(body)) throw new ArgumentException("Check the recipients, subject and message.");
            message.From=new MailAddress(email);message.To.Add(to);
            if(message.To.Count==0)throw new ArgumentException("Add a recipient.");
            message.Subject=subject;message.SubjectEncoding=Utf8;message.Body=body;message.BodyEncoding=Utf8;
            if(Regex.IsMatch(parent,@"\A<[^<>\s]{1,500}>\z")) {
                message.Headers.Add("In-Reply-To",parent);message.Headers.Add("References",parent);
            }
            return message;
        } catch {message.Dispose();throw;}
    }
    internal static object Request(string uid,string action,Dictionary<string,object> fields) {
        if(!Regex.IsMatch(uid,@"\A[\w-]{1,128}\z")) throw new ArgumentException("Sign in to Monexus first.");
        if(!Array.Exists(new[]{"status","disconnect","connect","refresh","read","send"},a=>a==action)) throw new ArgumentException("Unknown mail action.");
        using(var key=Registry.CurrentUser.CreateSubKey(KeyPath)) {
            if(action=="disconnect"){key.DeleteValue(uid,false);return new {email=""};}
            string email=Field(fields,"email"),password=Field(fields,"password");
            if(action!="connect") {
                var saved=key.GetValue(uid) as byte[];
                if(saved==null) {
                    if(action=="status" || action=="refresh")return new {email=""};
                    throw new IOException("Connect a Gmail account first.");
                }
                var pair=Utf8.GetString(ProtectedData.Unprotect(saved,Utf8.GetBytes(uid),DataProtectionScope.CurrentUser)).Split('\n');
                email=pair[0];password=pair[1];
            }
            if(action=="status")return new {email};
            password=password.Replace(" ","");email=email.Trim();
            if(email.Length>254 || !Regex.IsMatch(email,@"\A[A-Za-z0-9.!#$%&'*+/=?^_{}|~-]+@[a-zA-Z0-9.-]+\z") || !Regex.IsMatch(password,@"\A[a-zA-Z0-9]{16}\z"))
                throw new ArgumentException("Enter your Google email address and 16-character app password.");
            if(action=="send") {
                using(var msg=Compose(email,fields))
                using(var smtp=new SmtpClient("smtp.gmail.com",587)) {
                    smtp.EnableSsl=true;smtp.UseDefaultCredentials=false;smtp.Credentials=new NetworkCredential(email,password);smtp.Timeout=30000;
                    smtp.Send(msg);
                }
                return new {email,sent=true};
            }
            using(var tcp=new TcpClient()) {
                var connecting=tcp.ConnectAsync(Server,993);
                if(!connecting.Wait(12000)) throw new IOException("Gmail did not respond. Try again.");
                tcp.ReceiveTimeout=tcp.SendTimeout=30000;
                using(var tls=new SslStream(tcp.GetStream(),false)) {
                    tls.ReadTimeout=tls.WriteTimeout=30000;
                    tls.AuthenticateAsClient(Server,null,SslProtocols.Tls12,true);
                    var result=Mailbox(new BufferedStream(tls,8192),tls,email,password,action,fields);
                    if(action=="connect") key.SetValue(uid,ProtectedData.Protect(Utf8.GetBytes(email+"\n"+password),Utf8.GetBytes(uid),DataProtectionScope.CurrentUser),RegistryValueKind.Binary);
                    return result;
                }
            }
        }
    }
}
