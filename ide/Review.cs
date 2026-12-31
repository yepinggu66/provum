using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Windows;
using System.Windows.Controls;
using System.Collections.Generic;
using System.Threading.Tasks;
using Microsoft.Win32;
namespace ProjectX {
partial class Studio {
 string ContextPacket(string goal,bool includeOpen){
  var sb=new StringBuilder();
  sb.AppendLine("请按目标修改 Project X 1.9 的当前文件 "+current.Title+"，只返回完整的 .px 源码，不要 Markdown。");
  sb.AppendLine("目标："+goal);
  sb.AppendLine("保留函数签名，不新增输入授权。可用 fn、let、if、while、return、print 和 assert。");
  foreach(var doc in docs.Where(d=>d==current||includeOpen)){
   sb.AppendLine("文件 "+doc.Title+(doc==current?"（当前）":"（参考）"));
   sb.AppendLine(doc.Box.Text);
  }
  return sb.ToString();
 }
 static string Delta(string before,string after){
  string[] a=before.Replace("\r","").Split('\n'),b=after.Replace("\r","").Split('\n');
  int start=0,end=0;
  while(start<a.Length&&start<b.Length&&a[start]==b[start])start++;
  if(start==a.Length&&start==b.Length)return "候选与原文一致";
  while(end<a.Length-start&&end<b.Length-start&&a[a.Length-1-end]==b[b.Length-1-end])end++;
  return String.Format("变更区从第 {0} 行开始    原文 {1} 行 → 候选 {2} 行",start+1,a.Length-start-end,b.Length-start-end);
 }
 static async Task<string> ValidateCandidate(string code,string cases){
  if(String.IsNullOrWhiteSpace(code))throw new Exception("请先粘贴候选代码。");
  if(code.Length+cases.Length>18000)throw new Exception("候选和测试合计超过自举路径的 18000 字符预算。");
  var audit=await InvokeTool("pxvm.exe","audit source.px",code);
  if(audit.Status!=0)throw new Exception(audit.Error);
  var trial=await InvokeTool("pxvm.exe","trial source.px policy.json",code+"\n"+cases);
  if(trial.Status!=0)throw new Exception(trial.Error);
  dynamic data=new System.Web.Script.Serialization.JavaScriptSerializer().DeserializeObject(trial.Text);
  if(!(bool)data["matched"])throw new Exception("两个结果不一致。");
  return "双编译器一致，受限运行输出一致。"+(String.IsNullOrWhiteSpace(cases)?"未附加业务测试。":"附加测试已执行。")+" 指令 "+data["original"]["instructions"]+" → "+data["optimized"]["instructions"];
 }
 void Review(){BuildReview().ShowDialog();}
 Window BuildReview(){
  var w=Tool("Project X Studio   /   AI 代码助手",1080,790);
  var area=new DockPanel();w.Content=new Border{Padding=new Thickness(20),Background=w.Background,Child=area};
  var title=Caption("AI 代码助手    /    "+current.Title,"82E3C7");title.FontSize=19;DockIt(area,title);
  DockIt(area,Caption("可粘贴代码，或预览并发送至 127.0.0.1 上兼容 chat/completions 的服务。生成后需手动验证。"));
  var row=new DockPanel();DockIt(area,row);
  var goal=Entry("在保持现有输出的前提下简化代码，并补充必要的边界检查。");
  var include=new CheckBox{Content="包含其他已打开的源码",Foreground=Ink("B9C8DF"),VerticalAlignment=VerticalAlignment.Center,Margin=new Thickness(14,0,12,0)};
  var status=Caption("候选会在无输入授权的 Windows Job 中执行。验证通过后仍需人工判断业务结果。","F5C58B");
  DockIt(row,Btn("复制需求与源码",()=>{try{
   Clipboard.SetText(ContextPacket(goal.Text,include.IsChecked==true));status.Text="已复制到本机剪贴板，请自行检查后决定是否分享。";
  }catch(Exception ex){status.Text=ex.Message;}}),Dock.Right);
  DockIt(row,include,Dock.Right);row.Children.Add(goal);
  var source=Entry(current.Box.Text,true);source.IsReadOnly=true;
  var candidate=Entry("",true);candidate.MaxLength=18000;
  ModelBar(w,area,goal,include,candidate,status);
  var tests=Entry("",true);tests.MaxLength=3000;tests.Height=78;
  var controls=new StackPanel{Orientation=Orientation.Horizontal,Margin=new Thickness(0,8,0,0)};
  DockIt(area,controls,Dock.Bottom);DockIt(area,status,Dock.Bottom);DockIt(area,tests,Dock.Bottom);
  DockIt(area,Caption("附加测试（可选）   ·   追加执行 PX 断言，例如 deviation.px 用 assert(kernel(105.0) == false)。不会写入源码。"),Dock.Bottom);
  var diff=Caption("等待候选代码","9EBCDA");DockIt(area,diff,Dock.Bottom);
  var columns=new System.Windows.Controls.Primitives.UniformGrid{Rows=1,Columns=2,Margin=new Thickness(0,10,0,4)};area.Children.Add(columns);
  foreach(var box in new[]{source,candidate}){
   var wrap=new DockPanel{Margin=new Thickness(0,0,7,0)};DockIt(wrap,Caption(box==source?"原文 · 只读":"候选 · 可编辑"));wrap.Children.Add(box);columns.Children.Add(wrap);
  }
  var adopt=Btn("在新标签打开",()=>{w.Close();New();current.Box.Text=candidate.Text;current.Box.CaretIndex=0;});
  adopt.IsEnabled=false;int revision=0;
  TextChangedEventHandler invalidate=(s,e)=>{revision++;adopt.IsEnabled=false;diff.Text=Delta(source.Text,candidate.Text);status.Text="内容已变更，等待验证。";};
  candidate.TextChanged+=invalidate;tests.TextChanged+=invalidate;
  var check=Btn("审查并验证",()=>{},true);
  check.Click+=async(s,e)=>{
   int captured=revision;check.IsEnabled=false;adopt.IsEnabled=false;
   status.Text="正在编译并对照运行…";
   try{
    string message=await ValidateCandidate(candidate.Text,tests.Text);
    if(captured==revision){status.Text=message;status.Foreground=Ink("7BE2B9");adopt.IsEnabled=true;}
   }catch(Exception ex){if(captured==revision){status.Text=ex.Message;status.Foreground=Ink("FF9E98");}}
   finally{check.IsEnabled=true;}
  };
  controls.Children.Add(Btn("复制原文到右侧",()=>candidate.Text=source.Text));
  controls.Children.Add(check);controls.Children.Add(adopt);
  return w;
 }
}
}
