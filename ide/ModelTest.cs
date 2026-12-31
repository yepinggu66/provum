using System;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
namespace ProjectX {
partial class Studio {
 void CheckModelAdapter(){
  bool invalid=false;
  try{ModelAddress("123@other");}catch{invalid=true;}
  Assert(invalid,"invalid endpoint");
  var listener=new TcpListener(IPAddress.Loopback,0);listener.Start();
  try{
   var uri=ModelAddress(((IPEndPoint)listener.LocalEndpoint).Port.ToString());
   var mock=Task.Run(()=>{
    using(var client=listener.AcceptTcpClient())
    using(var stream=client.GetStream()){
     client.ReceiveTimeout=5000;
     string header="";
     while(!header.EndsWith("\r\n\r\n")&&header.Length<8192){
      var b=stream.ReadByte();if(b<0)throw new IOException();header+=(char)b;
     }
     if(header.ToLowerInvariant().Contains("expect: 100-continue")){
      var interim=Encoding.ASCII.GetBytes("HTTP/1.1 100 Continue\r\n\r\n");stream.Write(interim,0,interim.Length);
     }
     int n=int.Parse(System.Text.RegularExpressions.Regex.Match(header,@"(?i)content-length:\s*(\d+)").Groups[1].Value);
     var buf=new byte[n];
     for(int at=0;at<n;){int count=stream.Read(buf,at,n-at);if(count==0)throw new IOException();at+=count;}
     string body=utf.GetString(buf);
     string response="{\"choices\":[{\"message\":{\"content\":\"print(42)\"}}]}";
     var data=Encoding.ASCII.GetBytes("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: "+response.Length+"\r\nConnection: close\r\n\r\n"+response);
     stream.Write(data,0,data.Length);
     return header.StartsWith("POST /v1/chat/completions ")&&body.Contains("test-model")&&body.Contains("test-program");
    }
   });
   var request=RequestSource(uri,"test-model","test-program",CancellationToken.None);
   Await(()=>request.IsCompleted&&mock.IsCompleted);
   Assert(mock.Result&&request.Result=="print(42)","loopback chat adapter");
   Console.WriteLine("PASS V1.9 loopback model adapter (mock) and endpoint validation");
  }finally{listener.Stop();}
 }
}
}
