using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Net.Security;
using System.Net.Sockets;
using System.Security.Authentication;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Win32;

// Read-only Gmail inbox. Only header fields cross the local WebView boundary.
internal static class GmailInbox {
    const string Server = "imap.gmail.com";
    const string KeyPath = @"Software\Monexus\Gmail";
    static readonly Encoding Utf8 = Encoding.UTF8;
    static string Header(string text,string field) {
        var match=Regex.Match(text,"^"+field+@":\s*(.*)$",RegexOptions.IgnoreCase|RegexOptions.Multiline);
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
    internal static List<object> ReadInbox(Stream input,Stream output,string email,string password) {
        if(email.Length>254 || !Regex.IsMatch(email,@"\A[A-Za-z0-9.!#$%&'*+/=?^_{}|~-]+@[a-zA-Z0-9.-]+\z") || !Regex.IsMatch(password,@"\A[a-zA-Z0-9]{16}\z"))
            throw new ArgumentException("Enter your Google email address and 16-character app password.");
        if(!Line(input).StartsWith("* OK",StringComparison.OrdinalIgnoreCase)) throw new IOException("Gmail is unavailable.");
        int count=0;
        var rows=new List<object>();
        Action<string,string> command=(tag,cmd)=>{
            var bytes=Utf8.GetBytes(tag+" "+cmd+"\r\n");
            output.Write(bytes,0,bytes.Length);output.Flush();
            for(int i=0;i<1000;i++){
                string reply=Line(input);
                if(reply.StartsWith(tag+" ")) {
                    if(reply.StartsWith(tag+" OK",StringComparison.OrdinalIgnoreCase)) return;
                    throw new IOException(tag=="a" ? "Gmail declined the sign-in. Check your app password and account’s IMAP access." : "Gmail could not open the inbox.");
                }
                var exists=Regex.Match(reply,@"^\* (\d+) EXISTS$");
                if(exists.Success) count=int.Parse(exists.Groups[1].Value,CultureInfo.InvariantCulture);
                var literal=Regex.Match(reply,@"\{(\d+)\}$");
                if(!literal.Success) continue;
                int length=int.Parse(literal.Groups[1].Value,CultureInfo.InvariantCulture);
                if(length>65536) throw new InvalidDataException("Gmail header is too large.");
                var data=new byte[length];
                for(int offset=0;offset<length;){
                    int got=input.Read(data,offset,length-offset);
                    if(got==0) throw new EndOfStreamException();offset+=got;
                }
                var tail=Line(input);
                var thread=Regex.Match(reply+" "+tail,@"X-GM-THRID (\d+)",RegexOptions.IgnoreCase);
                ulong id;
                if(!thread.Success || !UInt64.TryParse(thread.Groups[1].Value,out id)) continue;
                var headers=Regex.Replace(Utf8.GetString(data),@"\r?\n[ \t]+"," ");
                rows.Add(new {id=id.ToString("x"),subject=Header(headers,"Subject"),from=Header(headers,"From"),date=Header(headers,"Date")});
            }
            throw new IOException("Gmail did not finish its response.");
        };
        command("a","LOGIN \""+email+"\" \""+password+"\"");
        command("b","EXAMINE INBOX");
        if(count>0) command("c","FETCH "+Math.Max(1,count-24)+":"+count+" (X-GM-THRID BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE)]<0.16384>)");
        rows.Reverse();return rows;
    }
    internal static object Request(string uid,string action,string email,string password) {
        if(!Regex.IsMatch(uid,@"^[\w-]{1,128}$")) throw new ArgumentException("Sign in to Monexus first.");
        using(var key=Registry.CurrentUser.CreateSubKey(KeyPath)) {
            if(action=="disconnect"){key.DeleteValue(uid,false);return new {email="",rows=new object[0]};}
            if(action!="connect") {
                var saved=key.GetValue(uid) as byte[];
                if(saved==null) return new {email="",rows=new object[0]};
                var pair=Utf8.GetString(ProtectedData.Unprotect(saved,Utf8.GetBytes(uid),DataProtectionScope.CurrentUser)).Split('\n');
                email=pair[0];password=pair[1];
            }
            password=password.Replace(" ","");email=email.Trim();
            using(var tcp=new TcpClient()) {
                var connecting=tcp.ConnectAsync(Server,993);
                if(!connecting.Wait(12000)) throw new IOException("Gmail did not respond. Try again.");
                tcp.ReceiveTimeout=tcp.SendTimeout=15000;
                using(var tls=new SslStream(tcp.GetStream(),false)) {
                    tls.ReadTimeout=tls.WriteTimeout=15000;
                    tls.AuthenticateAsClient(Server,null,SslProtocols.Tls12,true);
                    var rows=ReadInbox(new BufferedStream(tls,8192),tls,email,password);
                    if(action=="connect") key.SetValue(uid,ProtectedData.Protect(Utf8.GetBytes(email+"\n"+password),Utf8.GetBytes(uid),DataProtectionScope.CurrentUser),RegistryValueKind.Binary);
                    return new {email,rows};
                }
            }
        }
    }
}
