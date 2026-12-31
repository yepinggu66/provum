using System;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using System.Net.Http;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Controls;

namespace ProjectX {
partial class Studio {
 string modelPort="11434",modelName="";
 static Uri ModelAddress(string port){
  int n;
  if(!Regex.IsMatch(port,@"^[0-9]{1,5}$")||!int.TryParse(port,out n)||n<1||n>65535)
   throw new Exception("请填写 1 至 65535 的本机端口号。");
  return new Uri("http://127.0.0.1:"+n+"/v1/chat/completions");
 }
 static async Task<string> RequestSource(Uri uri,string model,string text,CancellationToken token){
  if(!uri.Equals(ModelAddress(uri.Port.ToString()))||string.IsNullOrWhiteSpace(model)||model.Length>160||text.Length>64000)
   throw new Exception("请核对本机端口、模型名称和上下文长度。");
  var codec=new JavaScriptSerializer{MaxJsonLength=512000};
  var payload=codec.Serialize(new{model=model,stream=false,messages=new[]{new{role="user",content=text}}});
  using(var http=new HttpClient(new HttpClientHandler{UseProxy=false,UseCookies=false,AllowAutoRedirect=false,UseDefaultCredentials=false})){
   http.Timeout=TimeSpan.FromSeconds(90);http.MaxResponseContentBufferSize=512000;
   using(var body=new StringContent(payload,Encoding.UTF8,"application/json"))
   using(var response=await http.PostAsync(uri,body,token)){
    if(!response.IsSuccessStatusCode)throw new Exception("本机模型返回 HTTP "+(int)response.StatusCode+"，请核对模型名和服务接口。");
    var raw=await response.Content.ReadAsStringAsync();
    string value;
    try{
     dynamic data=codec.DeserializeObject(raw);
     value=(string)data["choices"][0]["message"]["content"];
    }catch{throw new Exception("响应不符合 chat/completions 的非流式格式。");}
    value=(value??"").Trim();
    var fence=Regex.Match(value,@"^\x60{3}[^\r\n]*\r?\n([\s\S]*?)\r?\n\x60{3}$");
    if(fence.Success)value=fence.Groups[1].Value.Trim();
    if(value.Length==0||value.Length>18000||value.Contains("\0"))throw new Exception("候选源码为空、含无效字符或超过 18000 字符。");
    return value;
   }
  }
 }
 bool PreviewPacket(Window parent,Uri address,string model,string packet){
  var dialog=Tool("确认发送给本机模型",850,595);dialog.Owner=parent;
  var panel=new DockPanel();dialog.Content=new Border{Padding=new Thickness(18),Background=dialog.Background,Child=panel};
  DockIt(panel,Caption(address+"    /    "+model,"7CE1C6"));
  DockIt(panel,Caption("下方全文会交给此端口的服务。本机服务也可能转发请求，请确认来源并检查敏感信息。"));
  var buttons=new StackPanel{Orientation=Orientation.Horizontal,Margin=new Thickness(0,10,0,0)};
  buttons.Children.Add(Btn("确认发送",()=>dialog.DialogResult=true,true));
  buttons.Children.Add(Btn("取消",()=>dialog.DialogResult=false));DockIt(panel,buttons,Dock.Bottom);
  var box=Entry(packet,true);box.IsReadOnly=true;panel.Children.Add(box);
  return dialog.ShowDialog()==true;
 }
 void ModelBar(Window w,DockPanel area,TextBox goal,CheckBox include,TextBox candidate,TextBlock status){
  var bar=new DockPanel{Margin=new Thickness(0,9,0,4)};
  var port=Entry(modelPort);port.Width=88;port.MaxLength=5;
  var model=Entry(modelName);model.MaxLength=160;model.ToolTip="由本机模型服务提供的模型 ID";
  var send=Btn("预览并请求生成",()=>{},true);var cancel=Btn("取消请求",()=>{});
  cancel.IsEnabled=false;
  DockIt(bar,cancel,Dock.Right);DockIt(bar,send,Dock.Right);
  DockIt(bar,Caption("本机端口   "),Dock.Left);DockIt(bar,port,Dock.Left);DockIt(bar,Caption("    模型 ID   "),Dock.Left);
  bar.Children.Add(model);DockIt(area,bar);
  CancellationTokenSource pending=null;bool closed=false;
  w.Closed+=(s,e)=>{closed=true;if(pending!=null)pending.Cancel();};
  cancel.Click+=(s,e)=>{if(pending!=null)pending.Cancel();};
  send.Click+=async(s,e)=>{
   try{
    var address=ModelAddress(port.Text.Trim());string id=model.Text.Trim();
    if(id.Length==0)throw new Exception("请输入本机模型服务提供的模型 ID。");
    var packet=ContextPacket(goal.Text,include.IsChecked==true);
    if(packet.Length>64000)throw new Exception("请求超过 64000 字符，请减少打开的文件。");
    if(!PreviewPacket(w,address,id,packet))return;
    modelName=id;modelPort=address.Port.ToString();
    pending=new CancellationTokenSource();var old=candidate.Text;
    send.IsEnabled=false;cancel.IsEnabled=true;status.Foreground=Ink("96D9FE");status.Text="等待本机模型响应…";
    var answer=await RequestSource(address,id,packet,pending.Token);
    if(closed||pending.IsCancellationRequested)return;
    if((old.Length>0||old!=candidate.Text)&&MessageBox.Show(w,"要用模型返回的代码替换右侧候选内容吗？","保留原始文件",MessageBoxButton.YesNo)!=MessageBoxResult.Yes){status.Text="已保留原来的候选内容。";return;}
    candidate.Text=answer;status.Text="已收到候选代码，尚未执行。检查代码、添加断言后再验证。";
   }catch(OperationCanceledException){status.Text="请求已取消或超时。";}
    catch(HttpRequestException){status.Text="未能连接本机模型。请确认端口和服务，或手动粘贴候选。";}
    catch(Exception ex){status.Text=ex.Message;}
   finally{send.IsEnabled=true;cancel.IsEnabled=false;if(pending!=null){pending.Dispose();pending=null;}}
  };
 }
}
}
